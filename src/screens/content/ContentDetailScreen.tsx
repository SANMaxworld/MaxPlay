import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { 
  Plus, 
  Check, 
  Share2, 
  Star, 
  Tv, 
  Film, 
  MessageSquare, 
  Send, 
  X, 
  Info, 
  HelpCircle, 
  ChevronDown, 
  Sparkles,
  Layers,
  Flame,
  ArrowLeft,
  Download,
  Play,
  Volume2,
  Clock,
  Globe,
  Copy,
  MoreVertical,
  List,
  LayoutGrid,
  Cast,
  Flag,
  AlertTriangle,
  ShieldAlert,
  Loader2,
  Server,
  Zap,
  Shield,
  ShieldCheck,
  Radio
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { ContentItem, CommentItem, CommentReplyItem, SeasonData } from '../../types';
import { InlinePlayer } from '../../components/player/InlinePlayer';
import { DownloadSelectionModal } from '../../components/downloads/DownloadSelectionModal';
import { downloadManager } from '../../services/DownloadManager';
import { SmartStreamService } from '../../services/smartStreamService';
import { ClientHlsDownloader } from '../../services/clientHlsDownloader';
import { NativeBridgeService } from '../../services/nativeBridgeService';
import {
  extractValidQualityLinksMap,
  hasAnyValidLinkInSources,
  isValidStreamUrl,
  resolveServerWhenMissingOrCorrupt,
} from '../../utils/serverSelection';
import { useAuthContext } from '../../context/AuthContext';
import { 
  subscribeToMyList, 
  toggleMyListItem, 
  subscribeToComments, 
  addCommentToContent, 
  toggleCommentLike,
  addReplyToComment,
  toggleReplyLike,
  deleteCommentFromContent,
  deleteReplyFromComment,
  submitCommentReport,
  saveUserProgress,
  getUserProgress,
  fetchExternalSeasons,
  subscribeToContent,
  SAMPLE_CONTENT_ITEMS 
} from '../../services/contentService';
import { CommentCard } from '../../components/common/CommentCard';
import { SoloLevelingSelectorModal } from '../../components/content/SoloLevelingSelectorModal';
import { NativeBanner } from '../../components/ads/NativeBanner';
import { adManager } from '../../services/adService';
import { STORAGE_KEYS } from '../../utils/constants';
import { useGeneralSettings } from '../../hooks/useGeneralSettings';

interface ContentDetailScreenProps {
  content: ContentItem | null;
  onBack: () => void;
  onSelectContent?: (item: ContentItem) => void;
  onStartDownload?: (item: any, partKey?: string) => void;
}

const formatResumeTime = (seconds: number) => {
  if (!seconds || isNaN(seconds) || seconds <= 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const hrs = Math.floor(mins / 60);
  if (hrs > 0) {
    const remMins = mins % 60;
    return `${hrs}:${remMins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

// 30 High-Quality Curated Recommendation Items (10 rows of 3 columns)
const CURATED_RECOMMENDATIONS: Partial<ContentItem>[] = [
  {
    id: 'demon-slayer-infinity-castle',
    title: 'A Place Where Only The Strong Stand',
    type: 'anime',
    rating: 9.8,
    year: 2024,
    country: 'Japan',
    genres: ['Action', 'Demons', 'Supernatural'],
    posterUrl: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'Aniplex HD', verified: true }
  },
  {
    id: 'cyber-neon-resonance',
    title: 'Neon Resonance 2099',
    type: 'anime',
    rating: 9.3,
    year: 2024,
    country: 'Japan',
    genres: ['Sci-Fi', 'Cyberpunk', 'Action'],
    posterUrl: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'Studio Trigger', verified: true }
  },
  {
    id: 'crimson-abyss-chronicles',
    title: 'Crimson Abyss: Eclipse',
    type: 'anime',
    rating: 9.5,
    year: 2023,
    country: 'Japan',
    genres: ['Dark Fantasy', 'Horror', 'Action'],
    posterUrl: 'https://images.unsplash.com/photo-1604011152285-3e284be572e4?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1604011152285-3e284be572e4?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'MAPPA Studio', verified: true }
  },
  {
    id: 'solo-leveling-shadow-monarch',
    title: 'Solo Leveling: Arise',
    type: 'anime',
    rating: 9.9,
    year: 2024,
    country: 'South Korea',
    genres: ['Action', 'Fantasy', 'Supernatural'],
    posterUrl: 'https://images.unsplash.com/photo-1563089145-599997674d42?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1563089145-599997674d42?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'A-1 Pictures', verified: true }
  },
  {
    id: 'jujutsu-kaisen-shibuya',
    title: 'Jujutsu Kaisen: Shibuya Arc',
    type: 'anime',
    rating: 9.8,
    year: 2023,
    country: 'Japan',
    genres: ['Action', 'Supernatural', 'Shounen'],
    posterUrl: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'MAPPA', verified: true }
  },
  {
    id: 'chainsaw-man-devil-hunter',
    title: 'Chainsaw Man: Reze Arc',
    type: 'movie',
    rating: 9.6,
    year: 2025,
    country: 'Japan',
    genres: ['Action', 'Gore', 'Supernatural'],
    posterUrl: 'https://images.unsplash.com/photo-1541562232579-512a21360020?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1541562232579-512a21360020?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'MAPPA Films', verified: true }
  },
  {
    id: 'bleach-thousand-year-blood-war',
    title: 'Bleach: Thousand-Year Blood War',
    type: 'anime',
    rating: 9.7,
    year: 2024,
    country: 'Japan',
    genres: ['Action', 'Supernatural', 'Sword'],
    posterUrl: 'https://images.unsplash.com/photo-1580477651163-f222687c4767?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1580477651163-f222687c4767?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'Studio Pierrot', verified: true }
  },
  {
    id: 'attack-on-titan-final-season',
    title: 'Attack on Titan: The Final Chapters',
    type: 'anime',
    rating: 9.9,
    year: 2023,
    country: 'Japan',
    genres: ['Action', 'Mystery', 'Dark Fantasy'],
    posterUrl: 'https://images.unsplash.com/photo-1546143977-96a9ce8b4d8d?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1546143977-96a9ce8b4d8d?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'MAPPA', verified: true }
  },
  {
    id: 'one-piece-wano-climax',
    title: 'One Piece: Gear 5 Awakening',
    type: 'anime',
    rating: 9.9,
    year: 2024,
    country: 'Japan',
    genres: ['Action', 'Adventure', 'Pirates'],
    posterUrl: 'https://images.unsplash.com/photo-1618331835717-801e976710b2?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1618331835717-801e976710b2?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'Toei Animation', verified: true }
  },
  {
    id: 'kaiju-no-8-defense-force',
    title: 'Kaiju No. 8',
    type: 'anime',
    rating: 9.1,
    year: 2024,
    country: 'Japan',
    genres: ['Action', 'Sci-Fi', 'Monsters'],
    posterUrl: 'https://images.unsplash.com/photo-1610403328249-14a51e60086c?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1610403328249-14a51e60086c?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'Production I.G', verified: true }
  },
  {
    id: 'wind-breaker-bofurin',
    title: 'WIND BREAKER',
    type: 'anime',
    rating: 8.9,
    year: 2024,
    country: 'Japan',
    genres: ['Action', 'Martial Arts', 'School'],
    posterUrl: 'https://images.unsplash.com/photo-1587588354456-ae376af71a25?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1587588354456-ae376af71a25?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'CloverWorks', verified: true }
  },
  {
    id: 'tokyo-ghoul-re-awakening',
    title: 'Tokyo Ghoul: Bloodline',
    type: 'anime',
    rating: 9.0,
    year: 2023,
    country: 'Japan',
    genres: ['Dark Fantasy', 'Horror', 'Action'],
    posterUrl: 'https://images.unsplash.com/photo-1579783902614-a3fb3927b675?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1579783902614-a3fb3927b675?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'Pierrot Plus', verified: true }
  },
  {
    id: 'frieren-beyond-journeys-end',
    title: 'Frieren: Beyond Journey\'s End',
    type: 'anime',
    rating: 9.9,
    year: 2024,
    country: 'Japan',
    genres: ['Fantasy', 'Adventure', 'Magic'],
    posterUrl: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'Madhouse', verified: true }
  },
  {
    id: 'vinland-saga-valhalla',
    title: 'Vinland Saga: Season 2',
    type: 'anime',
    rating: 9.7,
    year: 2023,
    country: 'Japan',
    genres: ['Historical', 'Drama', 'Action'],
    posterUrl: 'https://images.unsplash.com/photo-1533473359331-0135ef1b58bf?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1533473359331-0135ef1b58bf?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'MAPPA', verified: true }
  },
  {
    id: 'hunter-x-hunter-dark-continent',
    title: 'Hunter x Hunter: Dark Continent',
    type: 'anime',
    rating: 9.8,
    year: 2024,
    country: 'Japan',
    genres: ['Adventure', 'Fantasy', 'Action'],
    posterUrl: 'https://images.unsplash.com/photo-1563245372-f21724e3856d?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1563245372-f21724e3856d?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'Madhouse', verified: true }
  },
  {
    id: 'death-note-omega',
    title: 'Death Note: Legacy',
    type: 'anime',
    rating: 9.4,
    year: 2023,
    country: 'Japan',
    genres: ['Psychological', 'Thriller', 'Mystery'],
    posterUrl: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'Madhouse', verified: true }
  },
  {
    id: 'hells-paradise-jigokuraku',
    title: 'Hell\'s Paradise: Jigokuraku',
    type: 'anime',
    rating: 9.2,
    year: 2023,
    country: 'Japan',
    genres: ['Dark Fantasy', 'Ninja', 'Supernatural'],
    posterUrl: 'https://images.unsplash.com/photo-1518770660439-4636190af475?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1518770660439-4636190af475?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'MAPPA', verified: true }
  },
  {
    id: 'cyberpunk-edgerunners-night-city',
    title: 'Cyberpunk: Edgerunners',
    type: 'anime',
    rating: 9.7,
    year: 2023,
    country: 'Japan',
    genres: ['Sci-Fi', 'Cyberpunk', 'Gore'],
    posterUrl: 'https://images.unsplash.com/photo-1508739773434-c26b3d09e071?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1508739773434-c26b3d09e071?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'Trigger & CDPR', verified: true }
  },
  {
    id: 'demon-slayer-swordsmith-village',
    title: 'Demon Slayer: Swordsmith Village',
    type: 'anime',
    rating: 9.6,
    year: 2023,
    country: 'Japan',
    genres: ['Action', 'Demons', 'Historical'],
    posterUrl: 'https://images.unsplash.com/photo-1579783900882-c0d3dad7b119?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1579783900882-c0d3dad7b119?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'ufotable', verified: true }
  },
  {
    id: 'black-clover-sword-of-wizard-king',
    title: 'Black Clover: Sword of Wizard King',
    type: 'movie',
    rating: 9.3,
    year: 2023,
    country: 'Japan',
    genres: ['Magic', 'Action', 'Fantasy'],
    posterUrl: 'https://images.unsplash.com/photo-1568605117036-5fe5e7bab0b7?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1568605117036-5fe5e7bab0b7?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'Studio Pierrot', verified: true }
  },
  {
    id: 'dr-stone-new-world',
    title: 'Dr. STONE: New World',
    type: 'anime',
    rating: 9.1,
    year: 2024,
    country: 'Japan',
    genres: ['Adventure', 'Sci-Fi', 'Comedy'],
    posterUrl: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'TMS Entertainment', verified: true }
  },
  {
    id: 'blue-lock-neo-egoist',
    title: 'BLUE LOCK: Episode Nagi',
    type: 'movie',
    rating: 9.2,
    year: 2024,
    country: 'Japan',
    genres: ['Sports', 'Shounen', 'Thriller'],
    posterUrl: 'https://images.unsplash.com/photo-1508098682722-e99c43a406b2?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1508098682722-e99c43a406b2?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: '8bit Studio', verified: true }
  },
  {
    id: 'mashle-magic-and-muscles',
    title: 'MASHLE: Divine Visionary Arc',
    type: 'anime',
    rating: 9.0,
    year: 2024,
    country: 'Japan',
    genres: ['Comedy', 'Action', 'Magic'],
    posterUrl: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'A-1 Pictures', verified: true }
  },
  {
    id: 'haikyuu-battle-at-the-garbage-dump',
    title: 'Haikyu!! Dumpster Battle',
    type: 'movie',
    rating: 9.6,
    year: 2024,
    country: 'Japan',
    genres: ['Sports', 'Drama', 'School'],
    posterUrl: 'https://images.unsplash.com/photo-1461896836934-ffe607ba8211?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1461896836934-ffe607ba8211?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'Production I.G', verified: true }
  },
  {
    id: 'spy-x-family-code-white',
    title: 'SPY x FAMILY: Code White',
    type: 'movie',
    rating: 9.1,
    year: 2024,
    country: 'Japan',
    genres: ['Action', 'Comedy', 'Spy'],
    posterUrl: 'https://images.unsplash.com/photo-1579783901586-d88db74b4fe4?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1579783901586-d88db74b4fe4?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'WIT Studio & CloverWorks', verified: true }
  },
  {
    id: 'mushoku-tensei-jobless-reincarnation',
    title: 'Mushoku Tensei: Season 2',
    type: 'anime',
    rating: 9.5,
    year: 2024,
    country: 'Japan',
    genres: ['Isekai', 'Fantasy', 'Magic', 'Adventure'],
    posterUrl: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'Studio Bind', verified: true }
  },
  {
    id: 'overlord-sacred-kingdom-movie',
    title: 'Overlord: The Sacred Kingdom',
    type: 'movie',
    rating: 9.3,
    year: 2024,
    country: 'Japan',
    genres: ['Dark Fantasy', 'Isekai', 'Action'],
    posterUrl: 'https://images.unsplash.com/photo-1563089145-599997674d42?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1563089145-599997674d42?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'Madhouse', verified: true }
  },
  {
    id: 'shangri-la-frontier',
    title: 'Shangri-La Frontier',
    type: 'anime',
    rating: 9.0,
    year: 2024,
    country: 'Japan',
    genres: ['Gaming', 'Action', 'Fantasy'],
    posterUrl: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'C2C Studio', verified: true }
  },
  {
    id: 'danmachi-season-5',
    title: 'Is It Wrong to Pick Up Girls in a Dungeon? V',
    type: 'anime',
    rating: 9.2,
    year: 2024,
    country: 'Japan',
    genres: ['Fantasy', 'Action', 'Dungeon'],
    posterUrl: 'https://images.unsplash.com/photo-1604011152285-3e284be572e4?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1604011152285-3e284be572e4?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'J.C.Staff', verified: true }
  },
  {
    id: 're-zero-season-3',
    title: 'Re:Zero - Starting Life in Another World 3',
    type: 'anime',
    rating: 9.6,
    year: 2024,
    country: 'Japan',
    genres: ['Psychological', 'Isekai', 'Dark Fantasy'],
    posterUrl: 'https://images.unsplash.com/photo-1541562232579-512a21360020?w=800&auto=format&fit=crop&q=80',
    backdropUrl: 'https://images.unsplash.com/photo-1541562232579-512a21360020?w=1200&auto=format&fit=crop&q=80',
    videoUrl: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    uploader: { name: 'White Fox', verified: true }
  }
];

export const ContentDetailScreen: React.FC<ContentDetailScreenProps> = ({ 
  content: rawContent, 
  onBack, 
  onSelectContent, 
  onStartDownload 
}) => {
  const [externalSeasons, setExternalSeasons] = useState<SeasonData[] | null>(null);

  useEffect(() => {
    if (rawContent?.id && (rawContent as any)?.hasExternalSeasons) {
      fetchExternalSeasons(rawContent.id).then(seasons => {
        if (seasons && seasons.length > 0) {
          setExternalSeasons(seasons);
        }
      });
    }
  }, [rawContent?.id, (rawContent as any)?.hasExternalSeasons]);

  const content = useMemo(() => {
    if (!rawContent) return rawContent;
    const sData = (externalSeasons && externalSeasons.length > 0) ? externalSeasons : rawContent.seasonsData;
    let epList = rawContent.episodesList;
    if ((!epList || epList.length === 0) && sData && sData.length > 0) {
      epList = sData.flatMap((s: any) => s.episodes || []);
    }
    return {
      ...rawContent,
      seasonsData: sData,
      episodesList: epList
    };
  }, [rawContent, externalSeasons]);

  const { user, isLoading: isAuthLoading } = useAuthContext();
  const [activeTab, setActiveTab] = useState<'forYou' | 'comments'>('forYou');
  
  // Content type evaluation - Precise Movie vs Series / Anime
  const isMovie = useMemo(() => {
    if (!content) return false;
    if (content.type === 'movie' || content.type === 'film' || content.uploadMode === 'movie') return true;
    const seasons = content.seasonsData;
    const hasEpisodesInSeasons = Array.isArray(seasons) && seasons.some(s => Array.isArray(s?.episodes) && s.episodes.length > 0);
    const hasEpisodesList = Array.isArray(content.episodesList) && content.episodesList.length > 0;
    if (!hasEpisodesInSeasons && !hasEpisodesList && (Boolean(content.videoUrl) || (Array.isArray(content.videoLinks) && content.videoLinks.length > 0))) {
      return true;
    }
    return false;
  }, [content]);

  const isAnime = !isMovie && (content?.type === 'anime');
  const isAnimeContent = useMemo(() => {
    return Boolean(
      isAnime ||
      content?.type === 'anime' ||
      (content as any)?.isAnimeSalt ||
      (content as any)?.isAnimeWorld ||
      (content as any)?.animeWorldUrl ||
      (Array.isArray(content?.genres) && content.genres.some((g: any) => typeof g === 'string' && g.toLowerCase().includes('anime'))) ||
      (typeof content?.category === 'string' && content.category.toLowerCase().includes('anime')) ||
      (typeof (content as any)?.genre === 'string' && (content as any).genre.toLowerCase().includes('anime'))
    );
  }, [isAnime, content]);
  const isSeries = !isMovie;

  // Synchronously resolve saved state so the FIRST render already has the restored episode, part, language, quality, and time
  const initialSavedData = useMemo(() => {
    if (!content?.id) return null;
    try {
      // Direct history navigation hint (Ultra Pro Max instant restore)
      if ((content as any)?._historyResume) {
        const hr = (content as any)._historyResume;
        return {
          episodeIndex: hr.episodeIndex !== undefined ? hr.episodeIndex : (hr.currentEpisode ? hr.currentEpisode - 1 : (hr.episodeNum ? hr.episodeNum - 1 : 0)),
          seasonIndex: hr.seasonIndex ?? 0,
          partIndex: hr.partIndex ?? 0,
          currentTime: hr.watchedSeconds || hr.currentTime || 0,
          watchedSeconds: hr.watchedSeconds || hr.currentTime || 0,
          activeLanguage: hr.activeLanguage || '',
          activeQuality: hr.activeQuality || '720p',
          partProgressMap: hr.partProgressMap || {},
          seasonEpisodeMap: hr.seasonEpisodeMap || {}
        };
      }

      const userKey = user?.uid ? `maxplay_progress_${user.uid}_${content.id}` : null;
      const userSeriesKey = user?.uid ? `maxplay_series_progress_${user.uid}_${content.id}` : null;
      const globalKey = `maxplay_progress_${content.id}`;
      const globalSeriesKey = `maxplay_series_progress_${content.id}`;
      
      const raw = (userKey && localStorage.getItem(userKey)) || 
                  (userSeriesKey && localStorage.getItem(userSeriesKey)) ||
                  localStorage.getItem(globalKey) || 
                  localStorage.getItem(globalSeriesKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed) return parsed;
      }

      // Check in maxplay_watch_history array
      const historyRaw = localStorage.getItem(STORAGE_KEYS.WATCH_HISTORY || 'maxplay_watch_history');
      if (historyRaw) {
        const histList = JSON.parse(historyRaw);
        if (Array.isArray(histList)) {
          const match = histList.find((h: any) => h.contentId === content.id || h.id === content.id);
          if (match) {
            return {
              ...match,
              episodeIndex: match.episodeIndex !== undefined ? match.episodeIndex : (match.currentEpisode ? match.currentEpisode - 1 : (match.episodeNum ? match.episodeNum - 1 : 0))
            };
          }
        }
      }
    } catch (e) {
      console.warn('Initial storage load error:', e);
    }
    return null;
  }, [content, user?.uid]);

  // Multi-part, Episode, and Season State
  const [selectedSeasonIndex, setSelectedSeasonIndex] = useState(() => (initialSavedData?.seasonIndex !== undefined && !isMovie) ? initialSavedData.seasonIndex : 0);
  const [selectedEpisodeIndex, setSelectedEpisodeIndex] = useState(() => (initialSavedData?.episodeIndex !== undefined && !isMovie) ? initialSavedData.episodeIndex : 0);
  const [selectedPartIndex, setSelectedPartIndex] = useState(() => (initialSavedData?.partIndex !== undefined) ? initialSavedData.partIndex : 0);
  
  // Independent per-season episode memory map so switching seasons never bleeds or wipes state
  const [seasonEpisodeMap, setSeasonEpisodeMap] = useState<Record<number, number>>(() => {
    const map: Record<number, number> = {};
    if (initialSavedData?.seasonEpisodeMap && typeof initialSavedData.seasonEpisodeMap === 'object') {
      Object.assign(map, initialSavedData.seasonEpisodeMap);
    }
    if (initialSavedData?.seasonIndex !== undefined && initialSavedData?.episodeIndex !== undefined) {
      map[initialSavedData.seasonIndex] = initialSavedData.episodeIndex;
    }
    return map;
  });

  const { apkDownloadUrl, shareDownloadUrl } = useGeneralSettings();
  const [userInitiatedPlayTrigger, setUserInitiatedPlayTrigger] = useState<number>(0);
  const [isMyList, setIsMyList] = useState(false);
  const [showDownloadModal, setShowDownloadModal] = useState(false);
  const [offlineVideoUrl, setOfflineVideoUrl] = useState<string | null>(null);
  const [helpConfirmPending, setHelpConfirmPending] = useState(false);
  const helpConfirmTimerRef = useRef<any>(null);

  // Check if content or active episode is stored offline in IndexedDB
  useEffect(() => {
    if (!content) return;
    let isSubscribed = true;
    const epId = (content.type === 'series' || content.type === 'anime') ? `ep-${selectedEpisodeIndex + 1}` : undefined;
    downloadManager.getOfflineVideoUrl(content.id, epId, selectedEpisodeIndex).then((url) => {
      if (isSubscribed) {
        setOfflineVideoUrl(url);
      }
    });
    return () => {
      isSubscribed = false;
    };
  }, [content, selectedEpisodeIndex]);
  
  const [comments, setComments] = useState<any[]>([]);
  const [newComment, setNewComment] = useState('');
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);
  const [isNativePipActive, setIsNativePipActive] = useState(false);

  useEffect(() => {
    const prevHandler = (window as any).__onMaxPlayPipModeChanged;
    (window as any).__onMaxPlayPipModeChanged = (inPip: boolean) => {
      setIsNativePipActive(Boolean(inPip));
      if (typeof prevHandler === 'function') {
        try { prevHandler(inPip); } catch {}
      }
    };
    return () => {
      if ((window as any).__onMaxPlayPipModeChanged) {
        delete (window as any).__onMaxPlayPipModeChanged;
      }
    };
  }, []);
  
  // Independent playback, language, and quality state (respects Me > Settings preferred quality & language!)
  const [playbackPosition, setPlaybackPosition] = useState(() => initialSavedData?.currentTime || initialSavedData?.watchedSeconds || 0);
  const [activeLanguage, setActiveLanguage] = useState<string>(() => {
    if (initialSavedData?.activeLanguage) return initialSavedData.activeLanguage;
    try {
      return localStorage.getItem('maxplay_preferred_lang') || '';
    } catch {
      return '';
    }
  });
  const [activeQuality, setActiveQuality] = useState<string>(() => {
    try {
      const prefQ = localStorage.getItem('maxplay_preferred_quality') || localStorage.getItem('maxplay_video_quality');
      if (prefQ && prefQ.trim()) {
        const cleanPref = prefQ.trim();
        return cleanPref.toLowerCase() === 'auto' ? 'auto' : cleanPref;
      }
    } catch {}
    if (initialSavedData?.activeQuality && initialSavedData.activeQuality.toLowerCase() !== 'auto') {
      return initialSavedData.activeQuality;
    }
    // Always default to crisp 720p on first open so Details Screen knows immediately which exact quality URL to scrape & play!
    return '720p';
  });
  const [partProgressMap, setPartProgressMap] = useState<Record<string, { time: number; duration?: number; language?: string; quality?: string }>>(() => initialSavedData?.partProgressMap || {});

  // Ultra Pro Max Resume Controls & Anti-Overwrite Guards (non-blocking on first install so player starts immediately!)
  const [isCloudResumeChecking, setIsCloudResumeChecking] = useState<boolean>(false);
  const isCloudResumeResolvedRef = useRef<boolean>(!!initialSavedData);
  const userExplicitlyChoseEpisodeRef = useRef<boolean>(false);
  const maxWatchedEpisodeRef = useRef<number>(initialSavedData?.episodeIndex ?? 0);

  // Synchronously reset all playback and episode state when switching to a different content item
  useEffect(() => {
    userExplicitlyChoseEpisodeRef.current = false;
    const initialSaved = initialSavedData;
    setSelectedSeasonIndex(initialSaved?.seasonIndex !== undefined && !isMovie ? initialSaved.seasonIndex : 0);
    setSelectedEpisodeIndex(initialSaved?.episodeIndex !== undefined && !isMovie ? initialSaved.episodeIndex : 0);
    setSelectedPartIndex(initialSaved?.partIndex !== undefined ? initialSaved.partIndex : 0);
    setPlaybackPosition(initialSaved?.currentTime || initialSaved?.watchedSeconds || 0);
    setPartProgressMap(initialSaved?.partProgressMap || {});
    if (initialSaved?.activeLanguage) {
      setActiveLanguage(initialSaved.activeLanguage);
    }
    if (initialSaved?.activeQuality) {
      setActiveQuality(initialSaved.activeQuality);
    }
  }, [content?.id]);
  
  const [isAllEpisodesModalOpen, setIsAllEpisodesModalOpen] = useState<boolean>(false);
  const [isAutoNextEnabled, setIsAutoNextEnabled] = useState<boolean>(true);
  const [showDetails, setShowDetails] = useState(false);
  const [selectedServer, setSelectedServer] = useState<'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7'>('server1');
  const [isSynopsisExpanded, setIsSynopsisExpanded] = useState(false);
  const [isLanguageModalOpen, setIsLanguageModalOpen] = useState(false);
  const [isQualityModalOpen, setIsQualityModalOpen] = useState(false);
  const [isSeasonModalOpen, setIsSeasonModalOpen] = useState(false);
  const [isServerModalOpen, setIsServerModalOpen] = useState(false);
  const [discoveredAudioTracks, setDiscoveredAudioTracks] = useState<string[]>([]);
  const [s1DiscoveredAudioTracks, setS1DiscoveredAudioTracks] = useState<string[]>([]);
  const [s2DiscoveredAudioTracks, setS2DiscoveredAudioTracks] = useState<string[]>([]);
  const [s3DiscoveredAudioTracks, setS3DiscoveredAudioTracks] = useState<string[]>([]);
  const [s4DiscoveredAudioTracks, setS4DiscoveredAudioTracks] = useState<string[]>([]);
  const [s5DiscoveredAudioTracks, setS5DiscoveredAudioTracks] = useState<string[]>([]);
  const [s6DiscoveredAudioTracks, setS6DiscoveredAudioTracks] = useState<string[]>([]);
  const [s7DiscoveredAudioTracks, setS7DiscoveredAudioTracks] = useState<string[]>([]);
  const [discoveredQualities, setDiscoveredQualities] = useState<string[]>([]);
  const [s1DiscoveredQualities, setS1DiscoveredQualities] = useState<string[]>([]);
  const [s2DiscoveredQualities, setS2DiscoveredQualities] = useState<string[]>([]);
  const [s3DiscoveredQualities, setS3DiscoveredQualities] = useState<string[]>([]);
  const [s4DiscoveredQualities, setS4DiscoveredQualities] = useState<string[]>([]);
  const [s5DiscoveredQualities, setS5DiscoveredQualities] = useState<string[]>([]);
  const [s6DiscoveredQualities, setS6DiscoveredQualities] = useState<string[]>([]);
  const [s7DiscoveredQualities, setS7DiscoveredQualities] = useState<string[]>([]);
  const lastUserSelectedLangRef = useRef<string>('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [catalogItems, setCatalogItems] = useState<ContentItem[]>([]);

  // Remembered Server Selection helper
  const handleSelectServer = (srv: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7') => {
    saveProgressNow(playbackPosition, false, true);
    setSelectedServer(srv);
    setUserInitiatedPlayTrigger(Date.now());
    try {
      localStorage.setItem('maxplay_preferred_server', srv);
      if (content?.id) {
        localStorage.setItem(`maxplay_server_${content.id}`, srv);
      }
    } catch {}
  };

  // Auto-detect and restore remembered server; ONLY switch automatically when the selected server link is missing or corrupt
  useEffect(() => {
    if (!content) return;
    const ep0 = content.episodesList?.[0] || content.seasonsData?.[0]?.episodes?.[0];
    const hasS1 = Boolean(
      isValidStreamUrl(content.videoUrl) ||
      Object.keys(extractValidQualityLinksMap(content.qualityLinks)).length > 0 ||
      hasAnyValidLinkInSources(content.videoSources) ||
      isValidStreamUrl(ep0?.videoUrl) ||
      Object.keys(extractValidQualityLinksMap(ep0?.qualityLinks)).length > 0 ||
      hasAnyValidLinkInSources((ep0 as any)?.videoSources) ||
      (content.videoLinks && content.videoLinks.some((p: any) =>
        typeof p === 'string'
          ? isValidStreamUrl(p)
          : Boolean(
              isValidStreamUrl(p?.videoUrl) ||
              hasAnyValidLinkInSources(p?.videoSources) ||
              Object.keys(extractValidQualityLinksMap(p?.qualityLinks)).length > 0
            )
      ))
    );
    const hasS2 = Boolean(
      isValidStreamUrl(content.secondaryVideoUrl) ||
      isValidStreamUrl((content as any).secondaryServerUrl) ||
      isValidStreamUrl((content as any).secondaryUrl) ||
      Object.keys(extractValidQualityLinksMap(content.secondaryQualityLinks, (content as any).secondaryServerQualityLinks)).length > 0 ||
      isValidStreamUrl((ep0 as any)?.secondaryServerUrl) ||
      isValidStreamUrl((ep0 as any)?.secondaryVideoUrl) ||
      isValidStreamUrl((ep0 as any)?.secondaryUrl) ||
      Object.keys(extractValidQualityLinksMap((ep0 as any)?.secondaryServerQualityLinks, (ep0 as any)?.secondaryQualityLinks)).length > 0 ||
      (content.videoLinks && content.videoLinks.some((p: any) =>
        typeof p === 'object' &&
        Boolean(
          isValidStreamUrl(p?.secondaryVideoUrl) ||
          isValidStreamUrl(p?.secondaryServerUrl) ||
          isValidStreamUrl(p?.secondaryUrl)
        )
      ))
    );
    const hasS3 = Boolean(
      isValidStreamUrl(content.tertiaryVideoUrl) ||
      isValidStreamUrl(content.tertiaryServerUrl) ||
      isValidStreamUrl((content as any).redflixUrl) ||
      isValidStreamUrl((content as any).tertiaryUrl) ||
      Object.keys(extractValidQualityLinksMap(content.tertiaryQualityLinks, content.tertiaryServerQualityLinks, (content as any).redflixQualityLinks)).length > 0 ||
      hasAnyValidLinkInSources((content as any).tertiaryVideoSources) ||
      hasAnyValidLinkInSources((content as any).redflixVideoSources) ||
      (content as any).isRedFlix ||
      isValidStreamUrl((ep0 as any)?.tertiaryServerUrl) ||
      isValidStreamUrl((ep0 as any)?.tertiaryVideoUrl) ||
      isValidStreamUrl((ep0 as any)?.redflixUrl) ||
      isValidStreamUrl((ep0 as any)?.tertiaryUrl) ||
      (ep0 as any)?.isRedFlix ||
      Object.keys(extractValidQualityLinksMap((ep0 as any)?.tertiaryServerQualityLinks, (ep0 as any)?.tertiaryQualityLinks, (ep0 as any)?.redflixQualityLinks)).length > 0 ||
      hasAnyValidLinkInSources((ep0 as any)?.tertiaryVideoSources) ||
      hasAnyValidLinkInSources((ep0 as any)?.redflixVideoSources) ||
      (content.videoLinks && content.videoLinks.some((p: any) =>
        typeof p === 'object' &&
        Boolean(
          isValidStreamUrl(p?.tertiaryVideoUrl) ||
          isValidStreamUrl(p?.tertiaryServerUrl) ||
          isValidStreamUrl(p?.redflixUrl) ||
          isValidStreamUrl(p?.tertiaryUrl) ||
          p?.isRedFlix ||
          hasAnyValidLinkInSources(p?.tertiaryVideoSources) ||
          hasAnyValidLinkInSources(p?.redflixVideoSources)
        )
      )) ||
      (Array.isArray(content.seasonsData) && content.seasonsData.some((s: any) => s.episodes?.some((e: any) => e?.isRedFlix || e?.redflixUrl || e?.tertiaryVideoUrl || e?.tertiaryServerUrl || hasAnyValidLinkInSources(e?.tertiaryVideoSources) || hasAnyValidLinkInSources(e?.redflixVideoSources))))
    );
    const hasS4 = Boolean(
      isValidStreamUrl((content as any).quaternaryVideoUrl) ||
      isValidStreamUrl((content as any).quaternaryServerUrl) ||
      isValidStreamUrl((content as any).toonixUrl) ||
      isValidStreamUrl((content as any).quaternaryUrl) ||
      Object.keys(extractValidQualityLinksMap((content as any).quaternaryQualityLinks, (content as any).quaternaryServerQualityLinks, (content as any).toonixQualityLinks)).length > 0 ||
      (content as any).isToonix ||
      isValidStreamUrl((ep0 as any)?.quaternaryServerUrl) ||
      isValidStreamUrl((ep0 as any)?.quaternaryVideoUrl) ||
      isValidStreamUrl((ep0 as any)?.toonixUrl) ||
      isValidStreamUrl((ep0 as any)?.quaternaryUrl) ||
      (ep0 as any)?.isToonix ||
      Object.keys(extractValidQualityLinksMap((ep0 as any)?.quaternaryServerQualityLinks, (ep0 as any)?.quaternaryQualityLinks, (ep0 as any)?.toonixQualityLinks)).length > 0 ||
      (content.videoLinks && content.videoLinks.some((p: any) =>
        typeof p === 'object' &&
        Boolean(
          isValidStreamUrl(p?.quaternaryVideoUrl) ||
          isValidStreamUrl(p?.quaternaryServerUrl) ||
          isValidStreamUrl(p?.toonixUrl) ||
          isValidStreamUrl(p?.quaternaryUrl) ||
          p?.isToonix
        )
      )) ||
      (Array.isArray(content.seasonsData) && content.seasonsData.some((s: any) => s.episodes?.some((e: any) => e?.isToonix || e?.toonixUrl || e?.quaternaryVideoUrl || e?.quaternaryServerUrl)))
    );
    const hasS5 = Boolean(
      isValidStreamUrl((content as any).quinaryVideoUrl) ||
      isValidStreamUrl((content as any).quinaryServerUrl) ||
      isValidStreamUrl((content as any).ghostflixUrl) ||
      isValidStreamUrl((content as any).quinaryUrl) ||
      Object.keys(extractValidQualityLinksMap((content as any).quinaryQualityLinks, (content as any).quinaryServerQualityLinks, (content as any).ghostflixQualityLinks)).length > 0 ||
      hasAnyValidLinkInSources((content as any).quinaryVideoSources) ||
      hasAnyValidLinkInSources((content as any).ghostflixVideoSources) ||
      (content as any).isGhostFlix ||
      isValidStreamUrl((ep0 as any)?.quinaryServerUrl) ||
      isValidStreamUrl((ep0 as any)?.quinaryVideoUrl) ||
      isValidStreamUrl((ep0 as any)?.ghostflixUrl) ||
      isValidStreamUrl((ep0 as any)?.quinaryUrl) ||
      (ep0 as any)?.isGhostFlix ||
      Object.keys(extractValidQualityLinksMap((ep0 as any)?.quinaryServerQualityLinks, (ep0 as any)?.quinaryQualityLinks, (ep0 as any)?.ghostflixQualityLinks)).length > 0 ||
      hasAnyValidLinkInSources((ep0 as any)?.quinaryVideoSources) ||
      hasAnyValidLinkInSources((ep0 as any)?.ghostflixVideoSources) ||
      (content.videoLinks && content.videoLinks.some((p: any) =>
        typeof p === 'object' &&
        Boolean(
          isValidStreamUrl(p?.quinaryVideoUrl) ||
          isValidStreamUrl(p?.quinaryServerUrl) ||
          isValidStreamUrl(p?.ghostflixUrl) ||
          isValidStreamUrl(p?.quinaryUrl) ||
          p?.isGhostFlix
        )
      )) ||
      (Array.isArray(content.seasonsData) && content.seasonsData.some((s: any) => s.episodes?.some((e: any) => e?.isGhostFlix || e?.ghostflixUrl || e?.quinaryVideoUrl || e?.quinaryServerUrl)))
    );
    const hasSlotContent = (urlKeys: string[], qKeys: string[], vsKeys: string[], flagKey: string): boolean => {
      const checkObj = (obj: any): boolean => Boolean(
        obj && (
          obj[flagKey] ||
          urlKeys.some((k) => isValidStreamUrl(obj[k])) ||
          qKeys.some((k) => Object.keys(extractValidQualityLinksMap(obj[k])).length > 0) ||
          vsKeys.some((k) => hasAnyValidLinkInSources(obj[k]))
        )
      );
      return Boolean(
        checkObj(content) ||
        checkObj(ep0) ||
        (content.videoLinks && content.videoLinks.some((p: any) => typeof p === 'object' && checkObj(p))) ||
        (Array.isArray(content.seasonsData) && content.seasonsData.some((s: any) => s.episodes?.some((e: any) => checkObj(e))))
      );
    };
    const hasS6 = hasSlotContent(
      ['senaryVideoUrl', 'senaryServerUrl', 'sevenReelsUrl', 'senaryUrl'],
      ['senaryQualityLinks', 'senaryServerQualityLinks', 'sevenReelsQualityLinks'],
      ['senaryVideoSources', 'sevenReelsVideoSources'],
      'isSevenReels'
    );
    const hasS7 = hasSlotContent(
      ['septenaryVideoUrl', 'septenaryServerUrl', 'toonPlayUrl', 'septenaryUrl'],
      ['septenaryQualityLinks', 'septenaryServerQualityLinks', 'toonPlayQualityLinks'],
      ['septenaryVideoSources', 'toonPlayVideoSources'],
      'isToonPlay'
    );

    const isAnimeSaltUpload = Boolean(
      content.isAnimeSalt ||
      (ep0 as any)?.isAnimeSalt ||
      (Array.isArray(content.seasonsData) && content.seasonsData.some((s: any) => s.episodes?.some((e: any) => e?.isAnimeSalt)))
    );
    const isAnimeWorldUpload = Boolean(
      content.isAnimeWorld ||
      (ep0 as any)?.isAnimeWorld ||
      content.animeWorldUrl ||
      (ep0 as any)?.animeWorldUrl ||
      (Array.isArray(content.seasonsData) && content.seasonsData.some((s: any) => s.episodes?.some((e: any) => e?.isAnimeWorld || e?.animeWorldUrl || e?.secondaryVideoUrl || e?.secondaryServerUrl))) ||
      content.secondaryVideoUrl ||
      (content as any).secondaryServerUrl
    );

    let canUseS1 = false;
    let canUseS2 = false;

    if (isAnimeContent) {
      if (isAnimeSaltUpload) {
        canUseS1 = hasS1;
      } else if (!isAnimeWorldUpload) {
        canUseS1 = hasS1;
      } else {
        canUseS1 = false;
      }

      if (isAnimeWorldUpload) {
        canUseS2 = hasS2 || (!isAnimeSaltUpload && hasS1);
      } else {
        canUseS2 = false;
      }
    } else {
      canUseS1 = hasS1;
      canUseS2 = hasS2;
    }

    try {
      const savedPref = (content?.id && localStorage.getItem(`maxplay_server_${content.id}`)) || localStorage.getItem('maxplay_preferred_server');
      if (savedPref === 'server7' && hasS7) {
        setSelectedServer('server7');
      } else if (savedPref === 'server6' && hasS6) {
        setSelectedServer('server6');
      } else if (savedPref === 'server5' && hasS5) {
        setSelectedServer('server5');
      } else if (savedPref === 'server4' && hasS4) {
        setSelectedServer('server4');
      } else if (savedPref === 'server2' && canUseS2) {
        setSelectedServer('server2');
      } else if (canUseS1) {
        setSelectedServer('server1');
      } else if (canUseS2) {
        setSelectedServer('server2');
      } else if (hasS3) {
        setSelectedServer('server3');
      } else if (hasS4) {
        setSelectedServer('server4');
      } else if (hasS5) {
        setSelectedServer('server5');
      } else if (hasS6) {
        setSelectedServer('server6');
      } else if (hasS7) {
        setSelectedServer('server7');
      } else {
        setSelectedServer('server1');
      }
    } catch {
      setSelectedServer(canUseS1 ? 'server1' : (canUseS2 ? 'server2' : (hasS3 ? 'server3' : (hasS4 ? 'server4' : (hasS5 ? 'server5' : (hasS6 ? 'server6' : (hasS7 ? 'server7' : 'server1')))))));
    }
  }, [content?.id, externalSeasons]);

  // Report Modal States
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportingTarget, setReportingTarget] = useState<{ comment: CommentItem; reply?: CommentReplyItem } | null>(null);
  const [reportCategory, setReportCategory] = useState<string>('spoiler');
  const [reportReasonDetails, setReportReasonDetails] = useState<string>('');
  const [isSubmittingReport, setIsSubmittingReport] = useState<boolean>(false);
  
  const commentsSectionRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const lastSaveTimeRef = useRef<number>(0);
  const languageTriggerRef = useRef<HTMLButtonElement>(null);
  const qualityTriggerRef = useRef<HTMLButtonElement>(null);
  const seasonTriggerRef = useRef<HTMLButtonElement>(null);
  const serverTriggerRef = useRef<HTMLButtonElement>(null);

  // Initialize details screen ad grace period (10 min delay, max 2 popunders per Details screen)
  useEffect(() => {
    adManager.enterDetailsScreen(content?.id || 'detail');
    return () => {
      adManager.exitDetailsScreen();
    };
  }, [content?.id]);

  // Unique identifier for the active part to guarantee zero timestamp bleed
  const currentPartKey = useMemo(() => {
    if (isMovie) {
      return `movie_p${selectedPartIndex}`;
    }
    return `s${selectedSeasonIndex}_e${selectedEpisodeIndex}_p${selectedPartIndex}`;
  }, [isMovie, selectedSeasonIndex, selectedEpisodeIndex, selectedPartIndex]);

  // Real-time synchronization refs to guarantee zero-stale closure during rapid pause / close / navigation
  const stateRefs = useRef({
    content,
    user,
    selectedSeasonIndex,
    selectedEpisodeIndex,
    selectedPartIndex,
    currentPartKey,
    activeLanguage,
    activeQuality,
    playbackPosition,
    partProgressMap,
    seasonEpisodeMap,
    isMovie
  });

  useEffect(() => {
    stateRefs.current = {
      content,
      user,
      selectedSeasonIndex,
      selectedEpisodeIndex,
      selectedPartIndex,
      currentPartKey,
      activeLanguage,
      activeQuality,
      playbackPosition,
      partProgressMap,
      seasonEpisodeMap,
      isMovie
    };
  }, [
    content,
    user,
    selectedSeasonIndex,
    selectedEpisodeIndex,
    selectedPartIndex,
    currentPartKey,
    activeLanguage,
    activeQuality,
    playbackPosition,
    partProgressMap,
    seasonEpisodeMap,
    isMovie
  ]);

  // Core Save Progress Engine (Supports 5-sec sync, instant on-pause, and exit flush)
  const saveProgressNow = (time?: number, isFinished?: boolean, forceSave?: boolean, streamDuration?: number) => {
    const curState = stateRefs.current;
    if (!curState.content) return;

    let actualTime = isFinished ? 0 : (typeof time === 'number' ? time : curState.playbackPosition);
    
    // Ignore invalid early zero/low pulses unless explicitly finished or forced
    if (actualTime < 2 && !isFinished && curState.playbackPosition > 5 && !forceSave) {
      return;
    }

    // Dynamic duration resolution: stream duration > existing part duration > content duration
    const currentPart = curState.partProgressMap[curState.currentPartKey];
    const resolvedDuration = (streamDuration && streamDuration > 0)
      ? streamDuration 
      : (currentPart?.duration && currentPart.duration > 0 ? currentPart.duration : (curState.content.duration || 0));

    const updatedPartMap = {
      ...curState.partProgressMap,
      [curState.currentPartKey]: {
        time: actualTime,
        duration: resolvedDuration,
        language: curState.activeLanguage,
        quality: curState.activeQuality,
        updatedAt: Date.now()
      }
    };

    // Always keep stateRefs up to date immediately for instant read access without re-rendering
    curState.partProgressMap = updatedPartMap;
    curState.playbackPosition = actualTime;

    const now = Date.now();
    const isPlayerFullscreen = Boolean((window as any).__isMaxPlayPlayerFullscreen);
    // Avoid triggering 4,400-line ContentDetailScreen React re-renders frequently during active playback
    if (forceSave || isFinished || (!isPlayerFullscreen && now - lastSaveTimeRef.current >= 15000)) {
      setPartProgressMap(updatedPartMap);
      setPlaybackPosition(actualTime);
    }

    let shouldSyncCloud = forceSave || isFinished || (now - lastSaveTimeRef.current >= 5000);

    // ANTI-OVERWRITE PROTECTION (Ultra Pro Max Safe Guard):
    // 1. If cloud resume check is pending, and user has NOT explicitly chosen this episode,
    //    suppress ALL saving (both cloud and local) to prevent default Episode 1 from wiping cloud history
    if (!isCloudResumeResolvedRef.current && !userExplicitlyChoseEpisodeRef.current) {
      console.log('[ResumeGuard] Save suppressed: cloud resume is still pending');
      return;
    }

    // 2. If user previously reached a higher episode (e.g. Episode 27) and current episode is lower,
    //    and watch time on this lower episode is under 30 seconds, and user did NOT explicitly select it:
    if (!curState.isMovie && maxWatchedEpisodeRef.current > curState.selectedEpisodeIndex && actualTime < 30 && !userExplicitlyChoseEpisodeRef.current) {
      console.log('[ResumeGuard] Shielded higher episode', maxWatchedEpisodeRef.current, 'from being overwritten by episode', curState.selectedEpisodeIndex);
      return;
    }

    // Keep track of highest episode watched
    if (curState.selectedEpisodeIndex > maxWatchedEpisodeRef.current) {
      maxWatchedEpisodeRef.current = curState.selectedEpisodeIndex;
    }

    const curPartOffset = curState.selectedPartIndex < partOffsets.length ? (partOffsets[curState.selectedPartIndex] || 0) : 0;
    const globalCurTime = curPartOffset + actualTime;
    const globalDur = (totalEpisodeDuration && totalEpisodeDuration > 0) ? totalEpisodeDuration : resolvedDuration;
    const calcPercent = globalDur > 0 ? Math.min(100, Math.round((globalCurTime / globalDur) * 100)) : (resolvedDuration > 0 ? Math.min(100, Math.round((actualTime / resolvedDuration) * 100)) : 0);

    const progressPayload = {
      contentId: curState.content.id,
      title: curState.content.title,
      thumbnailUrl: curState.content.posterUrl || curState.content.backdropUrl || '',
      type: curState.isMovie ? 'movie' : (curState.content.type || 'anime'),
      seasonIndex: curState.selectedSeasonIndex,
      episodeIndex: curState.selectedEpisodeIndex,
      partIndex: curState.selectedPartIndex,
      activeLanguage: curState.activeLanguage,
      activeQuality: curState.activeQuality,
      currentTime: actualTime,
      watchedSeconds: actualTime,
      globalCurrentTime: globalCurTime,
      globalDuration: globalDur,
      duration: resolvedDuration,
      percentWatched: calcPercent,
      currentEpisode: curState.selectedEpisodeIndex + 1,
      totalEpisodes: curState.content.seasonsData?.[curState.selectedSeasonIndex]?.episodes?.length || curState.content.episodesList?.length || 1,
      partKey: curState.currentPartKey,
      partProgressMap: updatedPartMap,
      seasonEpisodeMap: {
        ...(curState.seasonEpisodeMap || {}),
        [curState.selectedSeasonIndex]: curState.selectedEpisodeIndex
      },
      lastWatchedAt: new Date().toISOString()
    };

    // 1. Save to User-Isolated LocalStorage & Global Fallback & Series Master Index
    try {
      if (curState.user?.uid) {
        localStorage.setItem(`maxplay_progress_${curState.user.uid}_${curState.content.id}`, JSON.stringify(progressPayload));
        localStorage.setItem(`maxplay_series_progress_${curState.user.uid}_${curState.content.id}`, JSON.stringify(progressPayload));
      }
      localStorage.setItem(`maxplay_progress_${curState.content.id}`, JSON.stringify(progressPayload));
      localStorage.setItem(`maxplay_series_progress_${curState.content.id}`, JSON.stringify(progressPayload));
    } catch (e) {
      console.warn('Local save progress error:', e);
    }

    // 2. Sync to Firebase Firestore (Every 5 seconds or Instant on Pause / Exit)
    if (shouldSyncCloud) {
      lastSaveTimeRef.current = now;
      if (curState.user?.uid) {
        saveUserProgress(curState.user.uid, curState.content.id, progressPayload).catch(console.warn);
      }
    }
  };

  // Robust Resume Restore on Load (User-Scoped localStorage + Dual Cloud Firestore)
  useEffect(() => {
    if (!content?.id) return;

    let isMounted = true;

    // Fast safety timeout: 2.5 seconds so cold network never blocks save guard
    const timeoutId = setTimeout(() => {
      if (isMounted) {
        setIsCloudResumeChecking(false);
        isCloudResumeResolvedRef.current = true;
      }
    }, 2500);

    // If auth is still initializing, wait for it before evaluating user state
    if (isAuthLoading && !user) {
      return () => {
        isMounted = false;
        clearTimeout(timeoutId);
      };
    }

    // Fetch latest from Firestore for current User Account
    if (user?.uid) {
      getUserProgress(user.uid, content.id).then((cloud) => {
        if (!isMounted) return;

        if (cloud) {
          if (cloud.episodeIndex !== undefined) {
            maxWatchedEpisodeRef.current = Math.max(maxWatchedEpisodeRef.current, cloud.episodeIndex);
          }

          if (cloud.partProgressMap && typeof cloud.partProgressMap === 'object') {
            setPartProgressMap(prev => ({ ...prev, ...cloud.partProgressMap }));
          }
          if (cloud.seasonEpisodeMap && typeof cloud.seasonEpisodeMap === 'object') {
            setSeasonEpisodeMap(prev => ({ ...prev, ...cloud.seasonEpisodeMap }));
          }

          if (cloud.lastWatchedAt || cloud.episodeIndex !== undefined || cloud.currentEpisode !== undefined) {
            let targetSeason = cloud.seasonIndex ?? 0;
            let targetEpisode = cloud.episodeIndex !== undefined ? cloud.episodeIndex : (cloud.currentEpisode ? cloud.currentEpisode - 1 : 0);
            let targetPart = cloud.partIndex ?? 0;
            let targetTime = cloud.currentTime || cloud.watchedSeconds || 0;

            // Auto-advance to next episode if previous episode completed (>90%)
            const isEpFinished = cloud.percentWatched >= 90 || cloud.isFinished;
            const seasonsList = (content.seasonsData && content.seasonsData.length > 0)
              ? content.seasonsData
              : [{ seasonNumber: 1, seasonTitle: "Season 1", episodes: content.episodesList || [] }];
            const currentSeasonEpisodes = seasonsList[targetSeason]?.episodes || [];

            if (isEpFinished && currentSeasonEpisodes.length > targetEpisode + 1) {
              targetEpisode = targetEpisode + 1;
              targetPart = 0;
              targetTime = 0;
            }

            // Only auto-restore if user hasn't deliberately tapped another episode in this session
            if (!userExplicitlyChoseEpisodeRef.current) {
              if (!isMovie) {
                setSelectedSeasonIndex(targetSeason);
                setSelectedEpisodeIndex(targetEpisode);
                setSeasonEpisodeMap(prev => ({ ...prev, [targetSeason]: targetEpisode }));
              }
              setSelectedPartIndex(targetPart);
              if (cloud.activeLanguage && !isQualityKeyString(cloud.activeLanguage)) {
                setActiveLanguage(cloud.activeLanguage);
              }
              const userGlobalQualityPref = localStorage.getItem('maxplay_preferred_quality') || localStorage.getItem('maxplay_video_quality');
              if (!userGlobalQualityPref && cloud.activeQuality && isQualityKeyString(cloud.activeQuality)) {
                setActiveQuality(cloud.activeQuality.toLowerCase() === 'auto' ? 'auto' : cloud.activeQuality);
              }
              setPlaybackPosition(targetTime);

              // Update stateRefs immediately
              stateRefs.current.selectedSeasonIndex = targetSeason;
              stateRefs.current.selectedEpisodeIndex = targetEpisode;
              stateRefs.current.selectedPartIndex = targetPart;
              stateRefs.current.playbackPosition = targetTime;
              stateRefs.current.currentPartKey = isMovie ? `movie_p${targetPart}` : `s${targetSeason}_e${targetEpisode}_p${targetPart}`;

              // Cache immediately into localStorage
              try {
                const localData = {
                  ...cloud,
                  seasonIndex: targetSeason,
                  episodeIndex: targetEpisode,
                  partIndex: targetPart,
                  currentTime: targetTime,
                  watchedSeconds: targetTime
                };
                localStorage.setItem(`maxplay_progress_${user.uid}_${content.id}`, JSON.stringify(localData));
                localStorage.setItem(`maxplay_series_progress_${user.uid}_${content.id}`, JSON.stringify(localData));
                localStorage.setItem(`maxplay_progress_${content.id}`, JSON.stringify(localData));
                localStorage.setItem(`maxplay_series_progress_${content.id}`, JSON.stringify(localData));
              } catch {
                // ignore
              }

              // Show reassuring resume indicator toast
              if (targetEpisode > 0 || targetTime > 15) {
                const epLabel = !isMovie ? `Episode ${targetEpisode + 1}` : 'Movie';
                setToastMessage(`Resumed ${epLabel}${targetTime > 15 ? ` from ${formatResumeTime(targetTime)}` : ''}`);
                setTimeout(() => setToastMessage(null), 3500);
              }
            }
          }
        }
      }).catch((err) => {
        console.warn('Cloud progress fetch warning:', err);
      }).finally(() => {
        if (isMounted) {
          isCloudResumeResolvedRef.current = true;
          setIsCloudResumeChecking(false);
        }
      });
    } else {
      isCloudResumeResolvedRef.current = true;
      setIsCloudResumeChecking(false);
    }

    // Attach window unload & visibility listeners for immediate save on tab/browser close
    const handleExitSave = () => {
      if (isCloudResumeResolvedRef.current || userExplicitlyChoseEpisodeRef.current) {
        saveProgressNow(stateRefs.current.playbackPosition, false, true);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (isCloudResumeResolvedRef.current || userExplicitlyChoseEpisodeRef.current) {
          saveProgressNow(stateRefs.current.playbackPosition, false, true);
        }
      }
    };

    window.addEventListener('beforeunload', handleExitSave);
    window.addEventListener('pagehide', handleExitSave);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      isMounted = false;
      clearTimeout(timeoutId);
      handleExitSave();
      window.removeEventListener('beforeunload', handleExitSave);
      window.removeEventListener('pagehide', handleExitSave);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [content?.id, user?.uid, isAuthLoading, isMovie]);

  // Recommendations read synchronously from ContentVault singleton (0 extra Firestore listeners)
  useEffect(() => {
    return subscribeToContent((items) => {
      if (items && Array.isArray(items)) {
        setCatalogItems(items);
      }
    });
  }, []);

  // Subscribe to My List (100% Local Phone Storage via LocalUserVault)
  useEffect(() => {
    if (!user?.uid || !content?.id) return;
    const unsubscribe = subscribeToMyList(user.uid, (items) => {
      const match = items.includes(content.id);
      setIsMyList(match);
    });
    return () => unsubscribe();
  }, [user?.uid, content?.id]);

  // Subscribe to Comments
  useEffect(() => {
    if (!content?.id) return;
    const unsubscribe = subscribeToComments(content.id, (fetchedComments) => {
      setComments(fetchedComments);
    });
    return () => unsubscribe();
  }, [content?.id]);

  if (!content) return null;

  // --- Derive Active Playback Data from Backend Schema ---
  let playerTitle = content.title;
  let playerVideoUrl = offlineVideoUrl || content.videoUrl || '';
  if (offlineVideoUrl) {
    playerTitle = `${playerTitle} (Offline)`;
  }
  let playerQualityLinks: Record<string, string> = content.qualityLinks || {};
  let playerVideoSources: Record<string, any> = content.videoSources || {};
  let playerChunks = content.chunks;
  let hasNext = false;

  // 1. SERIES / ANIME MODE DATA RESOLUTION
  let activeSeasonEpisodes: any[] = [];
  let totalEpisodes = 0;
  let currentEpisodePartsCount = 1;
  let currentEpisode: any = null;

  if (isSeries && !isMovie) {
    const seasonsList = (content.seasonsData && content.seasonsData.length > 0) 
      ? content.seasonsData 
      : [{ seasonNumber: 1, seasonTitle: "Season 1", episodes: content.episodesList || [] }];

    const currentSeason = seasonsList[selectedSeasonIndex] || seasonsList[0];
    activeSeasonEpisodes = currentSeason?.episodes || [];
    totalEpisodes = activeSeasonEpisodes.length;

    const currentEp = activeSeasonEpisodes[selectedEpisodeIndex] || activeSeasonEpisodes[0];
    currentEpisode = currentEp;

    if (currentEp) {
      const epExtraParts = Array.isArray(currentEp.videoLinks) ? currentEp.videoLinks : [];
      currentEpisodePartsCount = 1 + epExtraParts.length;

      playerTitle = `${content.title} - ${currentSeason.seasonTitle || currentSeason.title || `Season ${selectedSeasonIndex + 1}`} : ${currentEp.title || `Episode ${selectedEpisodeIndex + 1}`}`;

      if (selectedPartIndex === 0) {
        // Part 1 (Main)
        const epQualityObj =
          (currentEp.qualityLinks && typeof currentEp.qualityLinks === 'object' && Object.keys(currentEp.qualityLinks).length > 0)
            ? currentEp.qualityLinks
            : (content.qualityLinks && typeof content.qualityLinks === 'object' && Object.keys(content.qualityLinks).length > 0)
            ? content.qualityLinks
            : {};

        if (currentEp.videoSources && typeof currentEp.videoSources === 'object' && Object.keys(currentEp.videoSources).length > 0) {
          playerVideoSources = currentEp.videoSources;
          const targetLang =
            (activeLanguage &&
              Object.keys(currentEp.videoSources).find((k) => k.toLowerCase().trim() === activeLanguage.toLowerCase().trim())) ||
            Object.keys(currentEp.videoSources)[0];
          const langEntry = targetLang ? currentEp.videoSources[targetLang] : undefined;
          if (langEntry && typeof langEntry === 'object') {
            playerQualityLinks = { ...epQualityObj, ...langEntry };
          } else {
            playerQualityLinks = { ...epQualityObj };
          }
          const smartInit = SmartStreamService.selectSourceUrlForQuality(
            typeof langEntry === 'string' && langEntry.trim().length > 0
              ? langEntry
              : (currentEp.videoUrl || content.videoUrl || ''),
            playerQualityLinks,
            activeQuality
          );
          playerQualityLinks = smartInit.cleanQualityLinks;
          playerVideoUrl = smartInit.chosenUrl;
        } else if (content.videoSources && typeof content.videoSources === 'object' && Object.keys(content.videoSources).length > 0) {
          playerVideoSources = content.videoSources;
          const targetLang =
            (activeLanguage &&
              Object.keys(content.videoSources).find((k) => k.toLowerCase().trim() === activeLanguage.toLowerCase().trim())) ||
            Object.keys(content.videoSources)[0];
          const langEntry = targetLang ? content.videoSources[targetLang] : undefined;
          if (langEntry && typeof langEntry === 'object') {
            playerQualityLinks = { ...epQualityObj, ...langEntry };
          } else {
            playerQualityLinks = { ...epQualityObj };
          }
          const smartInit = SmartStreamService.selectSourceUrlForQuality(
            typeof langEntry === 'string' && langEntry.trim().length > 0
              ? langEntry
              : (currentEp.videoUrl || content.videoUrl || ''),
            playerQualityLinks,
            activeQuality
          );
          playerQualityLinks = smartInit.cleanQualityLinks;
          playerVideoUrl = smartInit.chosenUrl;
        } else {
          playerQualityLinks = { ...epQualityObj };
          const smartInit = SmartStreamService.selectSourceUrlForQuality(
            currentEp.videoUrl || content.videoUrl || '',
            playerQualityLinks,
            activeQuality
          );
          playerQualityLinks = smartInit.cleanQualityLinks;
          playerVideoUrl = smartInit.chosenUrl;
        }
        if (currentEp.chunks) playerChunks = currentEp.chunks;
      } else if (selectedPartIndex > 0 && epExtraParts[selectedPartIndex - 1]) {
        // Extra Part (Part 2, Part 3...) - Fully independent quality and language system!
        const extraPartObj = epExtraParts[selectedPartIndex - 1];
        playerTitle = `${playerTitle} (Part ${selectedPartIndex + 1})`;
        const partQualityObj =
          (typeof extraPartObj === 'object' && extraPartObj?.qualityLinks && typeof extraPartObj.qualityLinks === 'object')
            ? extraPartObj.qualityLinks
            : {};

        if (typeof extraPartObj === 'object' && extraPartObj.videoSources && Object.keys(extraPartObj.videoSources).length > 0) {
          playerVideoSources = extraPartObj.videoSources;
          const targetLang =
            (activeLanguage &&
              Object.keys(extraPartObj.videoSources).find((k) => k.toLowerCase().trim() === activeLanguage.toLowerCase().trim())) ||
            Object.keys(extraPartObj.videoSources)[0];
          const langEntry = targetLang ? extraPartObj.videoSources[targetLang] : undefined;
          if (langEntry && typeof langEntry === 'object') {
            playerQualityLinks = { ...partQualityObj, ...langEntry };
          } else {
            playerQualityLinks = { ...partQualityObj };
          }
          const smartPart = SmartStreamService.selectSourceUrlForQuality(
            typeof langEntry === 'string' && langEntry.trim().length > 0
              ? langEntry
              : (extraPartObj.videoUrl || ''),
            playerQualityLinks,
            activeQuality
          );
          playerQualityLinks = smartPart.cleanQualityLinks;
          playerVideoUrl = smartPart.chosenUrl;
        } else if (typeof extraPartObj === 'object' && Object.keys(partQualityObj).length > 0) {
          playerQualityLinks = { ...partQualityObj };
          const smartPart = SmartStreamService.selectSourceUrlForQuality(
            extraPartObj.videoUrl || '',
            playerQualityLinks,
            activeQuality
          );
          playerQualityLinks = smartPart.cleanQualityLinks;
          playerVideoUrl = smartPart.chosenUrl;
          playerVideoSources = {};
        } else if (typeof extraPartObj === 'object' && extraPartObj.videoUrl) {
          playerVideoUrl = SmartStreamService.sanitizeStreamUrl(extraPartObj.videoUrl);
          playerVideoSources = {};
          playerQualityLinks = {};
        } else if (typeof extraPartObj === 'string') {
          playerVideoUrl = SmartStreamService.sanitizeStreamUrl(extraPartObj);
          playerVideoSources = {};
          playerQualityLinks = {};
        }
      }

      // Next Episode / Next Part detection
      if (selectedPartIndex + 1 < currentEpisodePartsCount) {
        hasNext = true;
      } else if (activeSeasonEpisodes.length > selectedEpisodeIndex + 1) {
        hasNext = true;
      } else if (seasonsList.length > selectedSeasonIndex + 1 && seasonsList[selectedSeasonIndex + 1]?.episodes?.length > 0) {
        hasNext = true;
      }
    }
  }

  // 2. MOVIE MODE DATA RESOLUTION
  let moviePartsList: any[] = [];
  let movieTotalParts = 1;
  let activeMoviePart: any = null;

  if (isMovie) {
    if (content.videoLinks && Array.isArray(content.videoLinks) && content.videoLinks.length > 0) {
      const validLinks = content.videoLinks.filter((p: any) =>
        p && (
          typeof p === 'string'
            ? p.trim().length > 0
            : Boolean(
                (p.videoSources && Object.keys(p.videoSources).length > 0) ||
                (p.qualityLinks && Object.keys(p.qualityLinks).length > 0) ||
                p.videoUrl ||
                p.secondaryVideoUrl ||
                p.secondaryServerUrl ||
                p.secondaryUrl ||
                p.tertiaryVideoUrl ||
                p.tertiaryServerUrl ||
                p.tertiaryUrl
              )
        )
      );
      if (validLinks.length > 0) {
        moviePartsList = validLinks;
        movieTotalParts = moviePartsList.length;
      } else {
        moviePartsList = [{
          videoSources: content.videoSources,
          qualityLinks: content.qualityLinks,
          videoUrl: content.videoUrl,
          secondaryVideoUrl: content.secondaryVideoUrl || (content as any).secondaryServerUrl,
          secondaryQualityLinks: content.secondaryQualityLinks || (content as any).secondaryServerQualityLinks,
          tertiaryVideoUrl: content.tertiaryVideoUrl || (content as any).tertiaryServerUrl,
          tertiaryQualityLinks: content.tertiaryQualityLinks || (content as any).tertiaryServerQualityLinks
        }];
        movieTotalParts = 1;
      }
    } else {
      moviePartsList = [{
        videoSources: content.videoSources,
        qualityLinks: content.qualityLinks,
        videoUrl: content.videoUrl,
        secondaryVideoUrl: content.secondaryVideoUrl || (content as any).secondaryServerUrl,
        secondaryQualityLinks: content.secondaryQualityLinks || (content as any).secondaryServerQualityLinks,
        tertiaryVideoUrl: content.tertiaryVideoUrl || (content as any).tertiaryServerUrl,
        tertiaryQualityLinks: content.tertiaryQualityLinks || (content as any).tertiaryServerQualityLinks
      }];
      movieTotalParts = 1;
    }

    activeMoviePart = moviePartsList[selectedPartIndex] || moviePartsList[0];
    playerTitle = selectedPartIndex > 0 ? `${content.title} (Part ${selectedPartIndex + 1})` : content.title;

    if (activeMoviePart) {
      const movieQualityObj =
        (typeof activeMoviePart === 'object' && activeMoviePart?.qualityLinks && typeof activeMoviePart.qualityLinks === 'object' && Object.keys(activeMoviePart.qualityLinks).length > 0)
          ? activeMoviePart.qualityLinks
          : (content.qualityLinks && typeof content.qualityLinks === 'object' && Object.keys(content.qualityLinks).length > 0)
          ? content.qualityLinks
          : {};

      if (typeof activeMoviePart === 'object' && activeMoviePart.videoSources && Object.keys(activeMoviePart.videoSources).length > 0) {
        playerVideoSources = activeMoviePart.videoSources;
        const targetLang =
          (activeLanguage &&
            Object.keys(activeMoviePart.videoSources).find((k) => k.toLowerCase().trim() === activeLanguage.toLowerCase().trim())) ||
          Object.keys(activeMoviePart.videoSources)[0];
        const langEntry = targetLang ? activeMoviePart.videoSources[targetLang] : undefined;
        if (langEntry && typeof langEntry === 'object') {
          playerQualityLinks = { ...movieQualityObj, ...langEntry };
        } else {
          playerQualityLinks = { ...movieQualityObj };
        }
        const smartMovie = SmartStreamService.selectSourceUrlForQuality(
          typeof langEntry === 'string' && langEntry.trim().length > 0
            ? langEntry
            : (activeMoviePart.videoUrl || content.videoUrl || ''),
          playerQualityLinks,
          activeQuality
        );
        playerQualityLinks = smartMovie.cleanQualityLinks;
        playerVideoUrl = smartMovie.chosenUrl;
      } else if (typeof activeMoviePart === 'object' && Object.keys(movieQualityObj).length > 0) {
        playerQualityLinks = { ...movieQualityObj };
        const smartMovie = SmartStreamService.selectSourceUrlForQuality(
          activeMoviePart.videoUrl || content.videoUrl || '',
          playerQualityLinks,
          activeQuality
        );
        playerQualityLinks = smartMovie.cleanQualityLinks;
        playerVideoUrl = smartMovie.chosenUrl;
        playerVideoSources = {};
      } else if (typeof activeMoviePart === 'string') {
        playerVideoUrl = SmartStreamService.sanitizeStreamUrl(activeMoviePart);
        playerVideoSources = {};
        playerQualityLinks = {};
      } else if (content.videoSources && Object.keys(content.videoSources).length > 0) {
        playerVideoSources = content.videoSources;
        const targetLang =
          (activeLanguage &&
            Object.keys(content.videoSources).find((k) => k.toLowerCase().trim() === activeLanguage.toLowerCase().trim())) ||
          Object.keys(content.videoSources)[0];
        const langEntry = targetLang ? content.videoSources[targetLang] : undefined;
        if (langEntry && typeof langEntry === 'object') {
          playerQualityLinks = { ...movieQualityObj, ...langEntry };
        } else {
          playerQualityLinks = { ...movieQualityObj };
        }
        const smartMovie = SmartStreamService.selectSourceUrlForQuality(
          typeof langEntry === 'string' && langEntry.trim().length > 0
            ? langEntry
            : (content.videoUrl || ''),
          playerQualityLinks,
          activeQuality
        );
        playerQualityLinks = smartMovie.cleanQualityLinks;
        playerVideoUrl = smartMovie.chosenUrl;
      } else {
        playerQualityLinks = { ...movieQualityObj };
        const smartMovie = SmartStreamService.selectSourceUrlForQuality(
          (typeof activeMoviePart === 'object' ? activeMoviePart?.videoUrl : '') || content.videoUrl || '',
          playerQualityLinks,
          activeQuality
        );
        playerQualityLinks = smartMovie.cleanQualityLinks;
        playerVideoUrl = smartMovie.chosenUrl;
      }
    }

    if (selectedPartIndex + 1 < movieTotalParts) {
      hasNext = true;
    }
  }

  // Helper to extract only non-empty quality links from dictionaries and verified downloadQualities arrays
  const extractNonEmptyQualityMap = (
    ...sources: Array<Record<string, any> | any[] | undefined | null>
  ): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const src of sources) {
      if (!src) continue;
      if (Array.isArray(src)) {
        for (const item of src) {
          const qId = String(item?.id || item?.quality || '').trim();
          const qUrl = SmartStreamService.sanitizeStreamUrl(item?.url || '');
          // Ignore temporary expiring .m3u8 tokens stored inside downloadQualities verification arrays
          const isTempHlsToken = SmartStreamService.isTemporaryHlsUrl(qUrl);
          if (qId && qUrl && !isTempHlsToken && !out[qId] && qId.toLowerCase() !== 'auto') {
            out[qId] = qUrl;
          }
        }
      } else if (typeof src === 'object') {
        for (const [k, v] of Object.entries(src)) {
          const cleanK = k.trim();
          const cleanV = typeof v === 'string' ? SmartStreamService.sanitizeStreamUrl(v) : '';
          const isTempHlsToken = SmartStreamService.isTemporaryHlsUrl(cleanV);
          if (cleanK && cleanV && !isTempHlsToken && !out[cleanK] && cleanK.toLowerCase() !== 'auto') {
            out[cleanK] = cleanV;
          }
        }
      }
      if (Object.keys(out).length > 0) break;
    }
    return out;
  };

  const firstNonEmptyUrl = (dict: Record<string, string>, ...fallbacks: Array<string | undefined | null>): string => {
    for (const fb of fallbacks) {
      const cleanFb = SmartStreamService.sanitizeStreamUrl(fb || '');
      if (cleanFb) return cleanFb;
    }
    for (const qKey of ['1080p', '720p', '480p', '360p', ...Object.keys(dict)]) {
      const val = dict[qKey];
      if (typeof val === 'string' && val.trim().length > 0) {
        return SmartStreamService.sanitizeStreamUrl(val);
      }
    }
    return '';
  };

  // 3. TRI-SERVER RESOLUTION (Server 1: Primary Voe.sx / HLS | Server 2: Secondary Filemoon / Byse | Server 3: Streamtape Direct)
  let primaryServerUrl = SmartStreamService.sanitizeStreamUrl(
    playerVideoUrl || firstNonEmptyUrl(playerQualityLinks, content.videoUrl)
  );
  const primaryServerQualityLinks: Record<string, string> =
    playerQualityLinks && typeof playerQualityLinks === 'object' ? { ...playerQualityLinks } : {};
  let secondaryServerUrl = '';
  let secondaryServerQualityLinks: Record<string, string> = {};
  let secondaryVideoSources: Record<string, any> = {};
  let tertiaryServerUrl = '';
  let tertiaryServerQualityLinks: Record<string, string> = {};
  let tertiaryVideoSources: Record<string, any> = {};
  let quaternaryServerUrl = '';
  let quaternaryServerQualityLinks: Record<string, string> = {};
  let quaternaryVideoSources: Record<string, any> = {};
  let quinaryServerUrl = '';
  let quinaryServerQualityLinks: Record<string, string> = {};
  let quinaryVideoSources: Record<string, any> = {};
  let senaryServerUrl = '';
  let senaryServerQualityLinks: Record<string, string> = {};
  let senaryVideoSources: Record<string, any> = {};
  let septenaryServerUrl = '';
  let septenaryServerQualityLinks: Record<string, string> = {};
  let septenaryVideoSources: Record<string, any> = {};

  if (isSeries && !isMovie && currentEpisode) {
    const epExtraParts = Array.isArray(currentEpisode.videoLinks) ? currentEpisode.videoLinks : [];
    const epPart0 =
      epExtraParts.length > 0 && typeof epExtraParts[0] === 'object' ? epExtraParts[0] : null;

    if (selectedPartIndex > 0 && epExtraParts[selectedPartIndex - 1] && typeof epExtraParts[selectedPartIndex - 1] === 'object') {
      const extraPartObj = epExtraParts[selectedPartIndex - 1];
      secondaryServerQualityLinks = extractNonEmptyQualityMap(
        extraPartObj.secondaryServerQualityLinks,
        extraPartObj.secondaryQualityLinks
      );
      secondaryServerUrl = firstNonEmptyUrl(
        secondaryServerQualityLinks,
        extraPartObj.secondaryServerUrl,
        extraPartObj.secondaryVideoUrl,
        extraPartObj.secondaryUrl
      );
      if (extraPartObj.secondaryVideoSources && typeof extraPartObj.secondaryVideoSources === 'object') {
        secondaryVideoSources = extraPartObj.secondaryVideoSources;
      }

      tertiaryServerQualityLinks = extractNonEmptyQualityMap(
        extraPartObj.tertiaryServerQualityLinks,
        extraPartObj.tertiaryQualityLinks
      );
      tertiaryServerUrl = firstNonEmptyUrl(
        tertiaryServerQualityLinks,
        extraPartObj.tertiaryServerUrl,
        extraPartObj.tertiaryVideoUrl,
        extraPartObj.tertiaryUrl
      );
      if (extraPartObj.tertiaryVideoSources && typeof extraPartObj.tertiaryVideoSources === 'object') {
        tertiaryVideoSources = extraPartObj.tertiaryVideoSources;
      } else if (extraPartObj.redflixVideoSources && typeof extraPartObj.redflixVideoSources === 'object') {
        tertiaryVideoSources = extraPartObj.redflixVideoSources;
      }

      quaternaryServerQualityLinks = extractNonEmptyQualityMap(
        extraPartObj.quaternaryServerQualityLinks,
        extraPartObj.quaternaryQualityLinks,
        extraPartObj.toonixQualityLinks
      );
      quaternaryServerUrl = firstNonEmptyUrl(
        quaternaryServerQualityLinks,
        extraPartObj.quaternaryServerUrl,
        extraPartObj.quaternaryVideoUrl,
        extraPartObj.toonixUrl,
        extraPartObj.quaternaryUrl
      );
      if (extraPartObj.quaternaryVideoSources && typeof extraPartObj.quaternaryVideoSources === 'object') {
        quaternaryVideoSources = extraPartObj.quaternaryVideoSources;
      }

      quinaryServerQualityLinks = extractNonEmptyQualityMap(
        extraPartObj.quinaryServerQualityLinks,
        extraPartObj.quinaryQualityLinks,
        extraPartObj.ghostflixQualityLinks
      );
      quinaryServerUrl = firstNonEmptyUrl(
        quinaryServerQualityLinks,
        extraPartObj.quinaryServerUrl,
        extraPartObj.quinaryVideoUrl,
        extraPartObj.ghostflixUrl,
        extraPartObj.quinaryUrl
      );
      if (extraPartObj.quinaryVideoSources && typeof extraPartObj.quinaryVideoSources === 'object') {
        quinaryVideoSources = extraPartObj.quinaryVideoSources;
      } else if (extraPartObj.ghostflixVideoSources && typeof extraPartObj.ghostflixVideoSources === 'object') {
        quinaryVideoSources = extraPartObj.ghostflixVideoSources;
      }
    } else {
      secondaryServerQualityLinks = extractNonEmptyQualityMap(
        (currentEpisode as any).secondaryServerQualityLinks,
        currentEpisode.secondaryQualityLinks,
        (currentEpisode as any).animeWorldQualityLinks,
        epPart0?.secondaryServerQualityLinks,
        epPart0?.secondaryQualityLinks,
        (epPart0 as any)?.animeWorldQualityLinks,
        (content as any).secondaryServerQualityLinks,
        content.secondaryQualityLinks,
        (content as any).animeWorldQualityLinks
      );
      secondaryServerUrl = firstNonEmptyUrl(
        secondaryServerQualityLinks,
        (currentEpisode as any).secondaryServerUrl,
        currentEpisode.secondaryVideoUrl,
        (currentEpisode as any).animeWorldUrl,
        (currentEpisode as any).secondaryUrl,
        epPart0?.secondaryServerUrl,
        epPart0?.secondaryVideoUrl,
        (epPart0 as any)?.animeWorldUrl,
        epPart0?.secondaryUrl,
        (content as any).secondaryServerUrl,
        content.secondaryVideoUrl,
        (content as any).animeWorldUrl,
        (content as any).secondaryUrl
      );
      if ((currentEpisode as any).secondaryVideoSources && typeof (currentEpisode as any).secondaryVideoSources === 'object') {
        secondaryVideoSources = (currentEpisode as any).secondaryVideoSources;
      }

      tertiaryServerQualityLinks = extractNonEmptyQualityMap(
        (currentEpisode as any).tertiaryServerQualityLinks,
        currentEpisode.tertiaryQualityLinks,
        epPart0?.tertiaryServerQualityLinks,
        epPart0?.tertiaryQualityLinks,
        (content as any).tertiaryServerQualityLinks,
        content.tertiaryQualityLinks
      );
      tertiaryServerUrl = firstNonEmptyUrl(
        tertiaryServerQualityLinks,
        (currentEpisode as any).tertiaryServerUrl,
        currentEpisode.tertiaryVideoUrl,
        (currentEpisode as any).tertiaryUrl,
        epPart0?.tertiaryServerUrl,
        epPart0?.tertiaryVideoUrl,
        epPart0?.tertiaryUrl,
        (content as any).tertiaryServerUrl,
        content.tertiaryVideoUrl,
        (content as any).tertiaryUrl
      );
      if ((currentEpisode as any).tertiaryVideoSources && typeof (currentEpisode as any).tertiaryVideoSources === 'object') {
        tertiaryVideoSources = (currentEpisode as any).tertiaryVideoSources;
      } else if ((currentEpisode as any).redflixVideoSources && typeof (currentEpisode as any).redflixVideoSources === 'object') {
        tertiaryVideoSources = (currentEpisode as any).redflixVideoSources;
      }

      quaternaryServerQualityLinks = extractNonEmptyQualityMap(
        (currentEpisode as any).quaternaryServerQualityLinks,
        (currentEpisode as any).quaternaryQualityLinks,
        (currentEpisode as any).toonixQualityLinks,
        (epPart0 as any)?.quaternaryServerQualityLinks,
        (epPart0 as any)?.quaternaryQualityLinks,
        (epPart0 as any)?.toonixQualityLinks,
        (content as any).quaternaryServerQualityLinks,
        (content as any).quaternaryQualityLinks,
        (content as any).toonixQualityLinks
      );
      quaternaryServerUrl = firstNonEmptyUrl(
        quaternaryServerQualityLinks,
        (currentEpisode as any).quaternaryServerUrl,
        (currentEpisode as any).quaternaryVideoUrl,
        (currentEpisode as any).toonixUrl,
        (currentEpisode as any).quaternaryUrl,
        (epPart0 as any)?.quaternaryServerUrl,
        (epPart0 as any)?.quaternaryVideoUrl,
        (epPart0 as any)?.toonixUrl,
        (epPart0 as any)?.quaternaryUrl,
        (content as any).quaternaryServerUrl,
        (content as any).quaternaryVideoUrl,
        (content as any).toonixUrl,
        (content as any).quaternaryUrl
      );
      if ((currentEpisode as any).quaternaryVideoSources && typeof (currentEpisode as any).quaternaryVideoSources === 'object') {
        quaternaryVideoSources = (currentEpisode as any).quaternaryVideoSources;
      }

      quinaryServerQualityLinks = extractNonEmptyQualityMap(
        (currentEpisode as any).quinaryServerQualityLinks,
        (currentEpisode as any).quinaryQualityLinks,
        (currentEpisode as any).ghostflixQualityLinks,
        (epPart0 as any)?.quinaryServerQualityLinks,
        (epPart0 as any)?.quinaryQualityLinks,
        (epPart0 as any)?.ghostflixQualityLinks,
        (content as any).quinaryServerQualityLinks,
        (content as any).quinaryQualityLinks,
        (content as any).ghostflixQualityLinks
      );
      quinaryServerUrl = firstNonEmptyUrl(
        quinaryServerQualityLinks,
        (currentEpisode as any).quinaryServerUrl,
        (currentEpisode as any).quinaryVideoUrl,
        (currentEpisode as any).ghostflixUrl,
        (currentEpisode as any).quinaryUrl,
        (epPart0 as any)?.quinaryServerUrl,
        (epPart0 as any)?.quinaryVideoUrl,
        (epPart0 as any)?.ghostflixUrl,
        (epPart0 as any)?.quinaryUrl,
        (content as any).quinaryServerUrl,
        (content as any).quinaryVideoUrl,
        (content as any).ghostflixUrl,
        (content as any).quinaryUrl
      );
      if ((currentEpisode as any).quinaryVideoSources && typeof (currentEpisode as any).quinaryVideoSources === 'object') {
        quinaryVideoSources = (currentEpisode as any).quinaryVideoSources;
      } else if ((currentEpisode as any).ghostflixVideoSources && typeof (currentEpisode as any).ghostflixVideoSources === 'object') {
        quinaryVideoSources = (currentEpisode as any).ghostflixVideoSources;
      }
    }
  } else {
    const contentPart0 =
      Array.isArray(content.videoLinks) && content.videoLinks.length > 0 && typeof content.videoLinks[0] === 'object'
        ? content.videoLinks[0]
        : null;
    const moviePart0 =
      Array.isArray((content as any).movieParts) && (content as any).movieParts.length > 0 && typeof (content as any).movieParts[0] === 'object'
        ? (content as any).movieParts[0]
        : null;

    if (activeMoviePart && typeof activeMoviePart === 'object') {
      secondaryServerQualityLinks = extractNonEmptyQualityMap(
        activeMoviePart.secondaryServerQualityLinks,
        activeMoviePart.secondaryQualityLinks,
        contentPart0?.secondaryServerQualityLinks,
        contentPart0?.secondaryQualityLinks,
        moviePart0?.secondaryServerQualityLinks,
        moviePart0?.secondaryQualityLinks,
        (content as any).secondaryServerQualityLinks,
        content.secondaryQualityLinks,
        (content as any).animeWorldQualityLinks
      );
      secondaryServerUrl = firstNonEmptyUrl(
        secondaryServerQualityLinks,
        activeMoviePart.secondaryServerUrl,
        activeMoviePart.secondaryVideoUrl,
        (activeMoviePart as any).animeWorldUrl,
        activeMoviePart.secondaryUrl,
        contentPart0?.secondaryServerUrl,
        contentPart0?.secondaryVideoUrl,
        (contentPart0 as any)?.animeWorldUrl,
        contentPart0?.secondaryUrl,
        moviePart0?.secondaryServerUrl,
        moviePart0?.secondaryVideoUrl,
        (moviePart0 as any)?.animeWorldUrl,
        moviePart0?.secondaryUrl,
        (content as any).secondaryServerUrl,
        content.secondaryVideoUrl,
        (content as any).animeWorldUrl,
        (content as any).secondaryUrl
      );
      if (activeMoviePart.secondaryVideoSources && typeof activeMoviePart.secondaryVideoSources === 'object') {
        secondaryVideoSources = activeMoviePart.secondaryVideoSources;
      } else if ((content as any).secondaryVideoSources && typeof (content as any).secondaryVideoSources === 'object') {
        secondaryVideoSources = (content as any).secondaryVideoSources;
      }

      tertiaryServerQualityLinks = extractNonEmptyQualityMap(
        activeMoviePart.tertiaryServerQualityLinks,
        activeMoviePart.tertiaryQualityLinks,
        contentPart0?.tertiaryServerQualityLinks,
        contentPart0?.tertiaryQualityLinks,
        moviePart0?.tertiaryServerQualityLinks,
        moviePart0?.tertiaryQualityLinks,
        (content as any).tertiaryServerQualityLinks,
        content.tertiaryQualityLinks
      );
      tertiaryServerUrl = firstNonEmptyUrl(
        tertiaryServerQualityLinks,
        activeMoviePart.tertiaryServerUrl,
        activeMoviePart.tertiaryVideoUrl,
        activeMoviePart.tertiaryUrl,
        contentPart0?.tertiaryServerUrl,
        contentPart0?.tertiaryVideoUrl,
        contentPart0?.tertiaryUrl,
        moviePart0?.tertiaryServerUrl,
        moviePart0?.tertiaryVideoUrl,
        moviePart0?.tertiaryUrl,
        (content as any).tertiaryServerUrl,
        content.tertiaryVideoUrl,
        (content as any).tertiaryUrl
      );
      if (activeMoviePart.tertiaryVideoSources && typeof activeMoviePart.tertiaryVideoSources === 'object') {
        tertiaryVideoSources = activeMoviePart.tertiaryVideoSources;
      } else if ((activeMoviePart as any).redflixVideoSources && typeof (activeMoviePart as any).redflixVideoSources === 'object') {
        tertiaryVideoSources = (activeMoviePart as any).redflixVideoSources;
      } else if ((content as any).tertiaryVideoSources && typeof (content as any).tertiaryVideoSources === 'object') {
        tertiaryVideoSources = (content as any).tertiaryVideoSources;
      } else if ((content as any).redflixVideoSources && typeof (content as any).redflixVideoSources === 'object') {
        tertiaryVideoSources = (content as any).redflixVideoSources;
      }

      quaternaryServerQualityLinks = extractNonEmptyQualityMap(
        (activeMoviePart as any).quaternaryServerQualityLinks,
        (activeMoviePart as any).quaternaryQualityLinks,
        (activeMoviePart as any).toonixQualityLinks,
        (contentPart0 as any)?.quaternaryServerQualityLinks,
        (contentPart0 as any)?.quaternaryQualityLinks,
        (contentPart0 as any)?.toonixQualityLinks,
        (moviePart0 as any)?.quaternaryServerQualityLinks,
        (moviePart0 as any)?.quaternaryQualityLinks,
        (moviePart0 as any)?.toonixQualityLinks,
        (content as any).quaternaryServerQualityLinks,
        (content as any).quaternaryQualityLinks,
        (content as any).toonixQualityLinks
      );
      quaternaryServerUrl = firstNonEmptyUrl(
        quaternaryServerQualityLinks,
        (activeMoviePart as any).quaternaryServerUrl,
        (activeMoviePart as any).quaternaryVideoUrl,
        (activeMoviePart as any).toonixUrl,
        (activeMoviePart as any).quaternaryUrl,
        (contentPart0 as any)?.quaternaryServerUrl,
        (contentPart0 as any)?.quaternaryVideoUrl,
        (contentPart0 as any)?.toonixUrl,
        (contentPart0 as any)?.quaternaryUrl,
        (moviePart0 as any)?.quaternaryServerUrl,
        (moviePart0 as any)?.quaternaryVideoUrl,
        (moviePart0 as any)?.toonixUrl,
        (moviePart0 as any)?.quaternaryUrl,
        (content as any).quaternaryServerUrl,
        (content as any).quaternaryVideoUrl,
        (content as any).toonixUrl,
        (content as any).quaternaryUrl
      );
      if ((activeMoviePart as any).quaternaryVideoSources && typeof (activeMoviePart as any).quaternaryVideoSources === 'object') {
        quaternaryVideoSources = (activeMoviePart as any).quaternaryVideoSources;
      } else if ((content as any).quaternaryVideoSources && typeof (content as any).quaternaryVideoSources === 'object') {
        quaternaryVideoSources = (content as any).quaternaryVideoSources;
      }

      quinaryServerQualityLinks = extractNonEmptyQualityMap(
        (activeMoviePart as any).quinaryServerQualityLinks,
        (activeMoviePart as any).quinaryQualityLinks,
        (activeMoviePart as any).ghostflixQualityLinks,
        (contentPart0 as any)?.quinaryServerQualityLinks,
        (contentPart0 as any)?.quinaryQualityLinks,
        (contentPart0 as any)?.ghostflixQualityLinks,
        (moviePart0 as any)?.quinaryServerQualityLinks,
        (moviePart0 as any)?.quinaryQualityLinks,
        (moviePart0 as any)?.ghostflixQualityLinks,
        (content as any).quinaryServerQualityLinks,
        (content as any).quinaryQualityLinks,
        (content as any).ghostflixQualityLinks
      );
      quinaryServerUrl = firstNonEmptyUrl(
        quinaryServerQualityLinks,
        (activeMoviePart as any).quinaryServerUrl,
        (activeMoviePart as any).quinaryVideoUrl,
        (activeMoviePart as any).ghostflixUrl,
        (activeMoviePart as any).quinaryUrl,
        (contentPart0 as any)?.quinaryServerUrl,
        (contentPart0 as any)?.quinaryVideoUrl,
        (contentPart0 as any)?.ghostflixUrl,
        (contentPart0 as any)?.quinaryUrl,
        (moviePart0 as any)?.quinaryServerUrl,
        (moviePart0 as any)?.quinaryVideoUrl,
        (moviePart0 as any)?.ghostflixUrl,
        (moviePart0 as any)?.quinaryUrl,
        (content as any).quinaryServerUrl,
        (content as any).quinaryVideoUrl,
        (content as any).ghostflixUrl,
        (content as any).quinaryUrl
      );
      if ((activeMoviePart as any).quinaryVideoSources && typeof (activeMoviePart as any).quinaryVideoSources === 'object') {
        quinaryVideoSources = (activeMoviePart as any).quinaryVideoSources;
      } else if ((activeMoviePart as any).ghostflixVideoSources && typeof (activeMoviePart as any).ghostflixVideoSources === 'object') {
        quinaryVideoSources = (activeMoviePart as any).ghostflixVideoSources;
      } else if ((content as any).quinaryVideoSources && typeof (content as any).quinaryVideoSources === 'object') {
        quinaryVideoSources = (content as any).quinaryVideoSources;
      } else if ((content as any).ghostflixVideoSources && typeof (content as any).ghostflixVideoSources === 'object') {
        quinaryVideoSources = (content as any).ghostflixVideoSources;
      }
    } else {
      secondaryServerQualityLinks = extractNonEmptyQualityMap(
        (content as any).secondaryServerQualityLinks,
        content.secondaryQualityLinks,
        (content as any).animeWorldQualityLinks
      );
      secondaryServerUrl = firstNonEmptyUrl(
        secondaryServerQualityLinks,
        (content as any).secondaryServerUrl,
        content.secondaryVideoUrl,
        (content as any).animeWorldUrl,
        (content as any).secondaryUrl
      );
      if ((content as any).secondaryVideoSources && typeof (content as any).secondaryVideoSources === 'object') {
        secondaryVideoSources = (content as any).secondaryVideoSources;
      }

      tertiaryServerQualityLinks = extractNonEmptyQualityMap(
        (content as any).tertiaryServerQualityLinks,
        content.tertiaryQualityLinks
      );
      tertiaryServerUrl = firstNonEmptyUrl(
        tertiaryServerQualityLinks,
        (content as any).tertiaryServerUrl,
        content.tertiaryVideoUrl,
        (content as any).tertiaryUrl
      );
      if ((content as any).tertiaryVideoSources && typeof (content as any).tertiaryVideoSources === 'object') {
        tertiaryVideoSources = (content as any).tertiaryVideoSources;
      } else if ((content as any).redflixVideoSources && typeof (content as any).redflixVideoSources === 'object') {
        tertiaryVideoSources = (content as any).redflixVideoSources;
      }

      quaternaryServerQualityLinks = extractNonEmptyQualityMap(
        (content as any).quaternaryServerQualityLinks,
        (content as any).quaternaryQualityLinks,
        (content as any).toonixQualityLinks
      );
      quaternaryServerUrl = firstNonEmptyUrl(
        quaternaryServerQualityLinks,
        (content as any).quaternaryServerUrl,
        (content as any).quaternaryVideoUrl,
        (content as any).toonixUrl,
        (content as any).quaternaryUrl
      );
      if ((content as any).quaternaryVideoSources && typeof (content as any).quaternaryVideoSources === 'object') {
        quaternaryVideoSources = (content as any).quaternaryVideoSources;
      }

      quinaryServerQualityLinks = extractNonEmptyQualityMap(
        (content as any).quinaryServerQualityLinks,
        (content as any).quinaryQualityLinks,
        (content as any).ghostflixQualityLinks
      );
      quinaryServerUrl = firstNonEmptyUrl(
        quinaryServerQualityLinks,
        (content as any).quinaryServerUrl,
        (content as any).quinaryVideoUrl,
        (content as any).ghostflixUrl,
        (content as any).quinaryUrl
      );
      if ((content as any).quinaryVideoSources && typeof (content as any).quinaryVideoSources === 'object') {
        quinaryVideoSources = (content as any).quinaryVideoSources;
      } else if ((content as any).ghostflixVideoSources && typeof (content as any).ghostflixVideoSources === 'object') {
        quinaryVideoSources = (content as any).ghostflixVideoSources;
      }
    }
  }

  // Hydrate Server 6 (7Reels) & Server 7 (ToonPlay) symmetrically across episode/part/content layers
  {
    const slotSources: any[] = [];
    if (isSeries && !isMovie && currentEpisode) {
      const epParts = Array.isArray(currentEpisode.videoLinks) ? currentEpisode.videoLinks : [];
      const epPart = selectedPartIndex > 0 ? epParts[selectedPartIndex - 1] : epParts[0];
      if (epPart && typeof epPart === 'object') slotSources.push(epPart);
      slotSources.push(currentEpisode);
      slotSources.push(content);
    } else {
      if (activeMoviePart && typeof activeMoviePart === 'object') slotSources.push(activeMoviePart);
      if (Array.isArray(content.videoLinks) && content.videoLinks[0] && typeof content.videoLinks[0] === 'object') {
        slotSources.push(content.videoLinks[0]);
      }
      if (Array.isArray((content as any).movieParts) && (content as any).movieParts[0] && typeof (content as any).movieParts[0] === 'object') {
        slotSources.push((content as any).movieParts[0]);
      }
      slotSources.push(content);
    }
    const hydrateExtraServer = (urlKeys: string[], qKeys: string[], vsKeys: string[]) => {
      const qMap = extractNonEmptyQualityMap(...slotSources.flatMap((src) => qKeys.map((k) => src?.[k])));
      const u = firstNonEmptyUrl(qMap, ...slotSources.flatMap((src) => urlKeys.map((k) => src?.[k])));
      let vs: Record<string, any> = {};
      for (const src of slotSources) {
        for (const k of vsKeys) {
          if (src?.[k] && typeof src[k] === 'object' && Object.keys(src[k]).length > 0) {
            vs = src[k];
            break;
          }
        }
        if (Object.keys(vs).length > 0) break;
      }
      return { qMap, u, vs };
    };
    const s6 = hydrateExtraServer(
      ['senaryServerUrl', 'senaryVideoUrl', 'sevenReelsUrl', 'senaryUrl'],
      ['senaryServerQualityLinks', 'senaryQualityLinks', 'sevenReelsQualityLinks'],
      ['senaryVideoSources', 'sevenReelsVideoSources']
    );
    senaryServerUrl = s6.u;
    senaryServerQualityLinks = s6.qMap;
    senaryVideoSources = s6.vs;

    const s7 = hydrateExtraServer(
      ['septenaryServerUrl', 'septenaryVideoUrl', 'toonPlayUrl', 'septenaryUrl'],
      ['septenaryServerQualityLinks', 'septenaryQualityLinks', 'toonPlayQualityLinks'],
      ['septenaryVideoSources', 'toonPlayVideoSources']
    );
    septenaryServerUrl = s7.u;
    septenaryServerQualityLinks = s7.qMap;
    septenaryVideoSources = s7.vs;
  }

  // Auto-normalize swapped Firestore server fields (e.g. cards uploaded before Admin Box2/Box3 alignment):
  // Canonical UI mapping: tertiary* ('server3') = UI Server 2 (Rose - Streamtape), secondary* ('server2') = UI Server 3 (Gold - Filemoon/Byse)
  {
    const isStreamtapeHost = (u: string) =>
      /(streamtape|streamta\.pe|strtape|strcloud|strtpe|stape\.|tapecontent|shavetape|tape\.to|antiadtape|watchadsontape|adblocktape|streamadblocker)/i.test(u || '');
    const isFilemoonByseHost = (u: string) =>
      /(filemoon|byse|fmoon|moonmov|kerapoxy|n1mwq|ico3c|f16px|sprintcdn|owphbf|r66nv9ed)/i.test(u || '');
    const secIsStreamtape = isStreamtapeHost(secondaryServerUrl);
    const terIsStreamtape = isStreamtapeHost(tertiaryServerUrl);
    const secIsFilemoon = isFilemoonByseHost(secondaryServerUrl);
    const terIsFilemoon = isFilemoonByseHost(tertiaryServerUrl);
    if ((secIsStreamtape && !terIsStreamtape) || (terIsFilemoon && !secIsFilemoon)) {
      const tmpUrl = secondaryServerUrl;
      const tmpLinks = secondaryServerQualityLinks;
      const tmpSources = secondaryVideoSources;
      secondaryServerUrl = tertiaryServerUrl;
      secondaryServerQualityLinks = tertiaryServerQualityLinks;
      secondaryVideoSources = tertiaryVideoSources;
      tertiaryServerUrl = tmpUrl;
      tertiaryServerQualityLinks = tmpLinks;
      tertiaryVideoSources = tmpSources;
    }
  }

  let activeEffectiveServer = selectedServer;
  let warmupS1Url = '';
  let warmupS2Url = '';
  let warmupS3Url = '';
  let warmupS4Url = '';
  let warmupS6Url = '';
  let warmupS7Url = '';
  let hasValidS1 = false;
  let hasValidS2 = false;
  let hasValidS3 = false;
  let hasValidS4 = false;
  let hasValidS5 = false;
  let hasValidS6 = false;
  let hasValidS7 = false;
  const availableServers: ('server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7')[] = [];

  if (!offlineVideoUrl) {
    let cleanS1QualityLinks = extractValidQualityLinksMap(playerQualityLinks);
    let cleanS2QualityLinks = extractValidQualityLinksMap(secondaryServerQualityLinks);
    const cleanS3QualityLinks = extractValidQualityLinksMap(tertiaryServerQualityLinks);
    const cleanS4QualityLinks = extractValidQualityLinksMap(quaternaryServerQualityLinks);
    const cleanS5QualityLinks = extractValidQualityLinksMap(quinaryServerQualityLinks);
    const cleanS6QualityLinks = extractValidQualityLinksMap(senaryServerQualityLinks);
    const cleanS7QualityLinks = extractValidQualityLinksMap(septenaryServerQualityLinks);

    const currentEpAny = currentEpisode as any;
    const isAnimeSaltUpload = Boolean(
      content.isAnimeSalt ||
      currentEpAny?.isAnimeSalt ||
      (Array.isArray(content.seasonsData) && content.seasonsData.some((s: any) => s.episodes?.some((e: any) => e?.isAnimeSalt)))
    );
    const isAnimeWorldUpload = Boolean(
      content.isAnimeWorld ||
      currentEpAny?.isAnimeWorld ||
      content.animeWorldUrl ||
      currentEpAny?.animeWorldUrl ||
      (Array.isArray(content.seasonsData) && content.seasonsData.some((s: any) => s.episodes?.some((e: any) => e?.isAnimeWorld || e?.animeWorldUrl || e?.secondaryVideoUrl || e?.secondaryServerUrl))) ||
      content.secondaryVideoUrl ||
      (content as any).secondaryServerUrl
    );
    const isToonixUpload = Boolean(
      content.isToonix ||
      currentEpAny?.isToonix ||
      content.toonixUrl ||
      currentEpAny?.toonixUrl ||
      quaternaryServerUrl ||
      Object.keys(cleanS4QualityLinks).length > 0 ||
      (Array.isArray(content.seasonsData) && content.seasonsData.some((s: any) => s.episodes?.some((e: any) => e?.isToonix || e?.toonixUrl || e?.quaternaryVideoUrl || e?.quaternaryServerUrl)))
    );
    const isGhostFlixUpload = Boolean(
      (content as any).isGhostFlix ||
      currentEpAny?.isGhostFlix ||
      (content as any).ghostflixUrl ||
      currentEpAny?.ghostflixUrl ||
      quinaryServerUrl ||
      Object.keys(cleanS5QualityLinks).length > 0 ||
      hasAnyValidLinkInSources(quinaryVideoSources) ||
      (Array.isArray(content.seasonsData) && content.seasonsData.some((s: any) => s.episodes?.some((e: any) => e?.isGhostFlix || e?.ghostflixUrl || e?.quinaryVideoUrl || e?.quinaryServerUrl)))
    );
    const hasSlotContent = (urlKeys: string[], qKeys: string[], vsKeys: string[], flagKey: string): boolean => {
      const checkObj = (obj: any): boolean => Boolean(
        obj && (
          obj[flagKey] ||
          urlKeys.some((k) => isValidStreamUrl(obj[k])) ||
          qKeys.some((k) => Object.keys(extractValidQualityLinksMap(obj[k])).length > 0) ||
          vsKeys.some((k) => hasAnyValidLinkInSources(obj[k]))
        )
      );
      return Boolean(
        checkObj(content) ||
        checkObj(currentEpAny) ||
        (content.videoLinks && content.videoLinks.some((p: any) => typeof p === 'object' && checkObj(p))) ||
        (Array.isArray(content.seasonsData) && content.seasonsData.some((s: any) => s.episodes?.some((e: any) => checkObj(e))))
      );
    };
    const hasS6 = hasSlotContent(
      ['senaryVideoUrl', 'senaryServerUrl', 'sevenReelsUrl', 'senaryUrl'],
      ['senaryQualityLinks', 'senaryServerQualityLinks', 'sevenReelsQualityLinks'],
      ['senaryVideoSources', 'sevenReelsVideoSources'],
      'isSevenReels'
    );
    const hasS7 = hasSlotContent(
      ['septenaryVideoUrl', 'septenaryServerUrl', 'toonPlayUrl', 'septenaryUrl'],
      ['septenaryQualityLinks', 'septenaryServerQualityLinks', 'toonPlayQualityLinks'],
      ['septenaryVideoSources', 'toonPlayVideoSources'],
      'isToonPlay'
    );

    if (isAnimeContent) {
      if (isAnimeSaltUpload) {
        hasValidS1 = Boolean(
          isValidStreamUrl(playerVideoUrl) ||
          Object.keys(cleanS1QualityLinks).length > 0 ||
          hasAnyValidLinkInSources(playerVideoSources)
        );
      } else if (!isAnimeWorldUpload) {
        hasValidS1 = Boolean(
          isValidStreamUrl(playerVideoUrl) ||
          Object.keys(cleanS1QualityLinks).length > 0 ||
          hasAnyValidLinkInSources(playerVideoSources)
        );
      } else {
        hasValidS1 = false;
      }

      if (isAnimeWorldUpload) {
        hasValidS2 = Boolean(
          isValidStreamUrl(secondaryServerUrl) ||
          Object.keys(cleanS2QualityLinks).length > 0 ||
          hasAnyValidLinkInSources(secondaryVideoSources) ||
          (!isAnimeSaltUpload && (isValidStreamUrl(playerVideoUrl) || Object.keys(cleanS1QualityLinks).length > 0))
        );
        if (!secondaryServerUrl && isValidStreamUrl(playerVideoUrl)) {
          secondaryServerUrl = playerVideoUrl;
        }
        if (Object.keys(cleanS2QualityLinks).length === 0 && Object.keys(cleanS1QualityLinks).length > 0) {
          secondaryServerQualityLinks = cleanS1QualityLinks;
          cleanS2QualityLinks = cleanS1QualityLinks;
        }
      } else {
        hasValidS2 = false;
      }

      hasValidS3 = Boolean(
        isValidStreamUrl(tertiaryServerUrl) ||
        Object.keys(cleanS3QualityLinks).length > 0 ||
        hasAnyValidLinkInSources(tertiaryVideoSources)
      );

      hasValidS4 = Boolean(
        isValidStreamUrl(quaternaryServerUrl) ||
        Object.keys(cleanS4QualityLinks).length > 0 ||
        hasAnyValidLinkInSources(quaternaryVideoSources) ||
        isToonixUpload
      );
      hasValidS5 = Boolean(
        isValidStreamUrl(quinaryServerUrl) ||
        Object.keys(cleanS5QualityLinks).length > 0 ||
        hasAnyValidLinkInSources(quinaryVideoSources) ||
        isGhostFlixUpload
      );
      hasValidS6 = Boolean(
        isValidStreamUrl(senaryServerUrl) ||
        Object.keys(cleanS6QualityLinks).length > 0 ||
        hasAnyValidLinkInSources(senaryVideoSources) ||
        (content as any).isSevenReels ||
        currentEpAny?.isSevenReels
      );
      hasValidS7 = Boolean(
        isValidStreamUrl(septenaryServerUrl) ||
        Object.keys(cleanS7QualityLinks).length > 0 ||
        hasAnyValidLinkInSources(septenaryVideoSources) ||
        (content as any).isToonPlay ||
        currentEpAny?.isToonPlay
      );
    } else {
      hasValidS1 = Boolean(
        isValidStreamUrl(playerVideoUrl) ||
        Object.keys(cleanS1QualityLinks).length > 0 ||
        hasAnyValidLinkInSources(playerVideoSources)
      );
      hasValidS2 = Boolean(
        isValidStreamUrl(secondaryServerUrl) ||
        Object.keys(cleanS2QualityLinks).length > 0 ||
        hasAnyValidLinkInSources(secondaryVideoSources)
      );
      hasValidS3 = Boolean(
        isValidStreamUrl(tertiaryServerUrl) ||
        Object.keys(cleanS3QualityLinks).length > 0 ||
        hasAnyValidLinkInSources(tertiaryVideoSources)
      );
      hasValidS4 = Boolean(
        isValidStreamUrl(quaternaryServerUrl) ||
        Object.keys(cleanS4QualityLinks).length > 0 ||
        hasAnyValidLinkInSources(quaternaryVideoSources) ||
        isToonixUpload
      );
      hasValidS5 = Boolean(
        isValidStreamUrl(quinaryServerUrl) ||
        Object.keys(cleanS5QualityLinks).length > 0 ||
        hasAnyValidLinkInSources(quinaryVideoSources) ||
        isGhostFlixUpload
      );
      hasValidS6 = Boolean(
        isValidStreamUrl(senaryServerUrl) ||
        Object.keys(cleanS6QualityLinks).length > 0 ||
        hasAnyValidLinkInSources(senaryVideoSources) ||
        (content as any).isSevenReels ||
        currentEpAny?.isSevenReels
      );
      hasValidS7 = Boolean(
        isValidStreamUrl(septenaryServerUrl) ||
        Object.keys(cleanS7QualityLinks).length > 0 ||
        hasAnyValidLinkInSources(septenaryVideoSources) ||
        (content as any).isToonPlay ||
        currentEpAny?.isToonPlay
      );
    }

    if (hasValidS1) availableServers.push('server1');
    if (hasValidS2) availableServers.push('server2');
    if (hasValidS3) availableServers.push('server3');
    if (hasValidS4) availableServers.push('server4');
    if (hasValidS5) availableServers.push('server5');
    if (hasValidS6) availableServers.push('server6');
    if (hasValidS7) availableServers.push('server7');

    if (availableServers.length === 0) {
      if (hasValidS4) availableServers.push('server4');
      else if (hasValidS5) availableServers.push('server5');
      else if (hasValidS6) availableServers.push('server6');
      else if (hasValidS7) availableServers.push('server7');
      else if (hasValidS2) availableServers.push('server2');
      else availableServers.push('server1');
    }

    const effectiveServer = availableServers.includes(selectedServer)
      ? selectedServer
      : availableServers[0];
    activeEffectiveServer = effectiveServer;

    if (hasValidS1) {
      warmupS1Url = SmartStreamService.selectSourceUrlForQuality(
        isValidStreamUrl(playerVideoUrl) ? playerVideoUrl : '',
        cleanS1QualityLinks,
        activeQuality
      ).chosenUrl || (isValidStreamUrl(playerVideoUrl) ? playerVideoUrl : '');
    }
    if (hasValidS2) {
      warmupS2Url = SmartStreamService.selectSourceUrlForQuality(
        isValidStreamUrl(secondaryServerUrl) ? secondaryServerUrl : '',
        cleanS2QualityLinks,
        activeQuality
      ).chosenUrl || (isValidStreamUrl(secondaryServerUrl) ? secondaryServerUrl : '');
    }
    if (hasValidS3) {
      warmupS3Url = SmartStreamService.selectSourceUrlForQuality(
        isValidStreamUrl(tertiaryServerUrl) ? tertiaryServerUrl : '',
        cleanS3QualityLinks,
        activeQuality
      ).chosenUrl || (isValidStreamUrl(tertiaryServerUrl) ? tertiaryServerUrl : '');
    }
    const isToonixPageUrl = (u: string): boolean => {
      const l = (u || '').toLowerCase();
      return (
        l.includes('toonix') &&
        (l.includes('/watch/') || l.includes('/show/')) &&
        !l.includes('/api/stream/s/') &&
        !l.includes('/hx')
      );
    };
    const hasOnlyStaleToonixHlsLinks = (links: Record<string, string>): boolean => {
      const vals = Object.values(links).filter(Boolean);
      if (vals.length === 0) return false;
      return vals.every((u) => {
        let dec = u;
        try { dec = decodeURIComponent(u); } catch {}
        const dl = dec.toLowerCase();
        return dl.includes('/api/stream/s/') || dl.includes('workers.dev/ep/');
      });
    };

    if (hasValidS4) {
      if (isValidStreamUrl(quaternaryServerUrl) && isToonixPageUrl(quaternaryServerUrl) && hasOnlyStaleToonixHlsLinks(cleanS4QualityLinks)) {
        warmupS4Url = quaternaryServerUrl;
      } else {
        warmupS4Url = SmartStreamService.selectSourceUrlForQuality(
          isValidStreamUrl(quaternaryServerUrl) ? quaternaryServerUrl : '',
          cleanS4QualityLinks,
          activeQuality
        ).chosenUrl || (isValidStreamUrl(quaternaryServerUrl) ? quaternaryServerUrl : '');
      }
    }
    if (hasValidS6) {
      warmupS6Url = SmartStreamService.selectSourceUrlForQuality(
        isValidStreamUrl(senaryServerUrl) ? senaryServerUrl : '',
        cleanS6QualityLinks,
        activeQuality
      ).chosenUrl || (isValidStreamUrl(senaryServerUrl) ? senaryServerUrl : '');
    }
    if (hasValidS7) {
      warmupS7Url = SmartStreamService.selectSourceUrlForQuality(
        isValidStreamUrl(septenaryServerUrl) ? septenaryServerUrl : '',
        cleanS7QualityLinks,
        activeQuality
      ).chosenUrl || (isValidStreamUrl(septenaryServerUrl) ? septenaryServerUrl : '');
    }

    if (effectiveServer === 'server2' && hasValidS2) {
      if (Object.keys(cleanS2QualityLinks).length > 0) {
        const smartS2 = SmartStreamService.selectSourceUrlForQuality(
          isValidStreamUrl(secondaryServerUrl) ? secondaryServerUrl : '',
          cleanS2QualityLinks,
          activeQuality
        );
        playerQualityLinks = smartS2.cleanQualityLinks;
        if (smartS2.chosenUrl) {
          playerVideoUrl = smartS2.chosenUrl;
        }
      } else if (isValidStreamUrl(secondaryServerUrl)) {
        playerVideoUrl = secondaryServerUrl;
      }
    } else if (effectiveServer === 'server3' && hasValidS3) {
      playerVideoSources = hasAnyValidLinkInSources(tertiaryVideoSources) ? tertiaryVideoSources : {};
      if (Object.keys(cleanS3QualityLinks).length > 0) {
        const smartS3 = SmartStreamService.selectSourceUrlForQuality(
          isValidStreamUrl(tertiaryServerUrl) ? tertiaryServerUrl : '',
          cleanS3QualityLinks,
          activeQuality
        );
        playerQualityLinks = smartS3.cleanQualityLinks;
        if (smartS3.chosenUrl) {
          playerVideoUrl = smartS3.chosenUrl;
        }
      } else if (isValidStreamUrl(tertiaryServerUrl)) {
        playerVideoUrl = tertiaryServerUrl;
      }
    } else if (effectiveServer === 'server4' && hasValidS4) {
      playerVideoSources = {};
      if (isValidStreamUrl(quaternaryServerUrl) && isToonixPageUrl(quaternaryServerUrl) && hasOnlyStaleToonixHlsLinks(cleanS4QualityLinks)) {
        // Legacy saved SSR HLS links (/api/stream/s/) fail when Toonix media CDN returns 522;
        // pass the Toonix watch page directly so live Tier 1 -> Tier 3B Hydrax MP4 failover runs cleanly.
        playerVideoUrl = quaternaryServerUrl;
        playerQualityLinks = {};
      } else if (Object.keys(cleanS4QualityLinks).length > 0) {
        const smartS4 = SmartStreamService.selectSourceUrlForQuality(
          isValidStreamUrl(quaternaryServerUrl) ? quaternaryServerUrl : '',
          cleanS4QualityLinks,
          activeQuality
        );
        playerQualityLinks = smartS4.cleanQualityLinks;
        if (smartS4.chosenUrl) {
          playerVideoUrl = smartS4.chosenUrl;
        }
      } else if (isValidStreamUrl(quaternaryServerUrl)) {
        playerVideoUrl = quaternaryServerUrl;
      }
    } else if (effectiveServer === 'server5' && hasValidS5) {
      playerVideoSources = hasAnyValidLinkInSources(quinaryVideoSources) ? quinaryVideoSources : {};
      if (Object.keys(cleanS5QualityLinks).length > 0) {
        const smartS5 = SmartStreamService.selectSourceUrlForQuality(
          isValidStreamUrl(quinaryServerUrl) ? quinaryServerUrl : '',
          cleanS5QualityLinks,
          activeQuality
        );
        playerQualityLinks = smartS5.cleanQualityLinks;
        if (smartS5.chosenUrl) {
          playerVideoUrl = smartS5.chosenUrl;
        }
      } else if (isValidStreamUrl(quinaryServerUrl)) {
        playerVideoUrl = quinaryServerUrl;
      }
    } else if (effectiveServer === 'server6' && hasValidS6) {
      playerVideoSources = hasAnyValidLinkInSources(senaryVideoSources) ? senaryVideoSources : {};
      if (Object.keys(cleanS6QualityLinks).length > 0) {
        const smartS6 = SmartStreamService.selectSourceUrlForQuality(
          isValidStreamUrl(senaryServerUrl) ? senaryServerUrl : '',
          cleanS6QualityLinks,
          activeQuality
        );
        playerQualityLinks = smartS6.cleanQualityLinks;
        if (smartS6.chosenUrl) {
          playerVideoUrl = smartS6.chosenUrl;
        }
      } else if (isValidStreamUrl(senaryServerUrl)) {
        playerVideoUrl = senaryServerUrl;
      }
    } else if (effectiveServer === 'server7' && hasValidS7) {
      playerVideoSources = hasAnyValidLinkInSources(septenaryVideoSources) ? septenaryVideoSources : {};
      if (Object.keys(cleanS7QualityLinks).length > 0) {
        const smartS7 = SmartStreamService.selectSourceUrlForQuality(
          isValidStreamUrl(septenaryServerUrl) ? septenaryServerUrl : '',
          cleanS7QualityLinks,
          activeQuality
        );
        playerQualityLinks = smartS7.cleanQualityLinks;
        if (smartS7.chosenUrl) {
          playerVideoUrl = smartS7.chosenUrl;
        }
      } else if (isValidStreamUrl(septenaryServerUrl)) {
        playerVideoUrl = septenaryServerUrl;
      }
    } else if (hasValidS1) {
      if (Object.keys(cleanS1QualityLinks).length > 0) {
        const smartS1 = SmartStreamService.selectSourceUrlForQuality(
          isValidStreamUrl(playerVideoUrl) ? playerVideoUrl : '',
          cleanS1QualityLinks,
          activeQuality
        );
        playerQualityLinks = smartS1.cleanQualityLinks;
        if (smartS1.chosenUrl) {
          playerVideoUrl = smartS1.chosenUrl;
          primaryServerUrl = smartS1.chosenUrl;
        }
      } else if (!isValidStreamUrl(playerVideoUrl)) {
        playerVideoUrl = '';
      }
    } else if (hasValidS2) {
      playerVideoUrl = secondaryServerUrl;
    } else if (hasValidS3) {
      playerVideoUrl = tertiaryServerUrl;
      if (hasAnyValidLinkInSources(tertiaryVideoSources)) {
        playerVideoSources = tertiaryVideoSources;
      }
    } else if (hasValidS4) {
      playerVideoUrl = quaternaryServerUrl;
    } else if (hasValidS5) {
      playerVideoUrl = quinaryServerUrl;
      if (hasAnyValidLinkInSources(quinaryVideoSources)) {
        playerVideoSources = quinaryVideoSources;
      }
    } else if (hasValidS6) {
      playerVideoUrl = senaryServerUrl;
      if (hasAnyValidLinkInSources(senaryVideoSources)) {
        playerVideoSources = senaryVideoSources;
      }
    } else if (hasValidS7) {
      playerVideoUrl = septenaryServerUrl;
      if (hasAnyValidLinkInSources(septenaryVideoSources)) {
        playerVideoSources = septenaryVideoSources;
      }
    }
  }

  // Keep selectedServer synced with current available server list
  useEffect(() => {
    if (availableServers.length > 0 && !availableServers.includes(selectedServer)) {
      setSelectedServer(availableServers[0]);
    }
  }, [availableServers.join(','), selectedServer]);

  // Zero-Delay Background Stream Warmup for Primary, Toonix (Server 4), 7Reels (Server 6), & ToonPlay (Server 7)
  useEffect(() => {
    if (offlineVideoUrl) return;
    const warmupTimer = setTimeout(() => {
      if (warmupS1Url) {
        SmartStreamService.prefetchStream(warmupS1Url);
      }
      if (warmupS4Url) {
        SmartStreamService.prefetchStream(warmupS4Url);
      }
      if (warmupS6Url) {
        SmartStreamService.prefetchStream(warmupS6Url);
      }
      if (warmupS7Url) {
        SmartStreamService.prefetchStream(warmupS7Url);
      }
    }, 40);
    return () => clearTimeout(warmupTimer);
  }, [content?.id, selectedSeasonIndex, selectedEpisodeIndex, offlineVideoUrl, warmupS1Url, warmupS4Url, warmupS6Url, warmupS7Url]);

  // Reset per-episode discovered tracks/qualities only when switching content or episode (never wipe cross-server cache on server toggle!)
  useEffect(() => {
    setDiscoveredAudioTracks([]);
    setS1DiscoveredAudioTracks([]);
    setS2DiscoveredAudioTracks([]);
    setS3DiscoveredAudioTracks([]);
    setS4DiscoveredAudioTracks([]);
    setS5DiscoveredAudioTracks([]);
    setS6DiscoveredAudioTracks([]);
    setS7DiscoveredAudioTracks([]);
    setDiscoveredQualities([]);
    setS1DiscoveredQualities([]);
    setS2DiscoveredQualities([]);
    setS3DiscoveredQualities([]);
    setS4DiscoveredQualities([]);
    setS5DiscoveredQualities([]);
    setS6DiscoveredQualities([]);
    setS7DiscoveredQualities([]);
  }, [content?.id, selectedSeasonIndex, selectedEpisodeIndex]);

  // Sync active server's discovered tracks/qualities when toggling Server 1..7
  useEffect(() => {
    setDiscoveredAudioTracks(
      selectedServer === 'server7'
        ? s7DiscoveredAudioTracks
        : selectedServer === 'server6'
        ? s6DiscoveredAudioTracks
        : selectedServer === 'server5'
        ? s5DiscoveredAudioTracks
        : selectedServer === 'server4'
        ? s4DiscoveredAudioTracks
        : selectedServer === 'server3'
        ? s3DiscoveredAudioTracks
        : selectedServer === 'server2'
        ? s2DiscoveredAudioTracks
        : s1DiscoveredAudioTracks
    );
    setDiscoveredQualities(
      selectedServer === 'server7'
        ? s7DiscoveredQualities
        : selectedServer === 'server6'
        ? s6DiscoveredQualities
        : selectedServer === 'server5'
        ? s5DiscoveredQualities
        : selectedServer === 'server4'
        ? s4DiscoveredQualities
        : selectedServer === 'server3'
        ? s3DiscoveredQualities
        : selectedServer === 'server2'
        ? s2DiscoveredQualities
        : s1DiscoveredQualities
    );
  }, [selectedServer, s1DiscoveredAudioTracks, s2DiscoveredAudioTracks, s3DiscoveredAudioTracks, s4DiscoveredAudioTracks, s5DiscoveredAudioTracks, s6DiscoveredAudioTracks, s7DiscoveredAudioTracks, s1DiscoveredQualities, s2DiscoveredQualities, s3DiscoveredQualities, s4DiscoveredQualities, s5DiscoveredQualities, s6DiscoveredQualities, s7DiscoveredQualities]);

  const isQualityKeyString = (val?: string): boolean => {
    if (!val || typeof val !== 'string') return false;
    return /^(\d{3,4}p|4k|2k|8k|hd|fhd|uhd|sd|auto)$/i.test(val.trim());
  };

  // Track Server 1..7 specific languages and Unified Languages
  const { s1SpecificLanguages, s2SpecificLanguages, s3SpecificLanguages, s4SpecificLanguages, s5SpecificLanguages, s6SpecificLanguages, s7SpecificLanguages, availableLanguages } = useMemo(() => {
    const s1List: string[] = [];
    const s2List: string[] = [];
    const merged: string[] = [];

    const addLangTo = (targetArr: string[], raw?: any) => {
      if (!raw) return;
      const str = typeof raw === 'string' ? raw : raw?.name || raw?.label || raw?.lang || '';
      if (!str || typeof str !== 'string') return;
      const parts = str.split(/[,/|•+]+/).map((s) => s.trim()).filter(Boolean);
      for (const part of parts) {
        if (
          !part ||
          part.toLowerCase() === 'default' ||
          part.toLowerCase() === 'default audio' ||
          part.toLowerCase() === 'unknown' ||
          part.toLowerCase() === 'und' ||
          part.toLowerCase().startsWith('audio track') ||
          isQualityKeyString(part)
        ) {
          continue;
        }
        const normalized = ClientHlsDownloader.normalizeLanguageLabel(part, part) || part;
        if (!normalized || isQualityKeyString(normalized)) continue;
        if (!targetArr.some((m) => m.toLowerCase() === normalized.toLowerCase())) {
          targetArr.push(normalized);
        }
        if (!merged.some((m) => m.toLowerCase() === normalized.toLowerCase())) {
          merged.push(normalized);
        }
      }
    };

    const epPart0 =
      Array.isArray(currentEpisode?.videoLinks) &&
      currentEpisode.videoLinks.length > 0 &&
      typeof currentEpisode.videoLinks[0] === 'object'
        ? currentEpisode.videoLinks[0]
        : null;
    const contentPart0 =
      Array.isArray(content.videoLinks) &&
      content.videoLinks.length > 0 &&
      typeof content.videoLinks[0] === 'object'
        ? content.videoLinks[0]
        : null;

    // --- 1. Server 1 Specific Languages ---
    const s1LiveTracks = [...s1DiscoveredAudioTracks];
    if (selectedServer === 'server1' && discoveredAudioTracks.length > 0) {
      discoveredAudioTracks.forEach((l) => {
        if (!s1LiveTracks.includes(l)) s1LiveTracks.push(l);
      });
    }
    s1LiveTracks.forEach((l) => addLangTo(s1List, l));

    // Only accept manual per-language entries when entries map to DIFFERENT stream URLs
    // (never treat Admin Verify metadata copied across keys as streaming audio tracks)
    const addDistinctManualVideoSources = (vsObj: any, target: string[]) => {
      if (!vsObj || typeof vsObj !== 'object') return;
      const entries = Object.entries(vsObj).filter(([k]) => k && k.toLowerCase() !== 'default');
      if (entries.length === 0) return;
      const urlSet = new Set<string>();
      entries.forEach(([, qMap]) => {
        if (typeof qMap === 'string' && qMap.trim()) {
          urlSet.add(qMap.trim());
        } else if (qMap && typeof qMap === 'object') {
          Object.values(qMap as Record<string, any>).forEach((u) => {
            if (typeof u === 'string' && u.trim()) urlSet.add(u.trim());
          });
        }
      });
      if (urlSet.size > 1) {
        entries.forEach(([l]) => addLangTo(target, l));
      }
    };

    if (currentEpisode?.videoSources && typeof currentEpisode.videoSources === 'object') {
      addDistinctManualVideoSources(currentEpisode.videoSources, s1List);
    }
    if (activeMoviePart && typeof activeMoviePart === 'object' && activeMoviePart.videoSources && typeof activeMoviePart.videoSources === 'object') {
      addDistinctManualVideoSources(activeMoviePart.videoSources, s1List);
    }
    if (content.videoSources && typeof content.videoSources === 'object') {
      addDistinctManualVideoSources(content.videoSources, s1List);
    }

    // --- 2. Server 2 Specific Languages (live player tracks + distinct manual videoSources ONLY) ---
    const s2LiveTracks = [...s2DiscoveredAudioTracks];
    if (selectedServer === 'server2' && discoveredAudioTracks.length > 0) {
      discoveredAudioTracks.forEach((l) => {
        if (!s2LiveTracks.includes(l)) s2LiveTracks.push(l);
      });
    }
    s2LiveTracks.forEach((l) => addLangTo(s2List, l));
    if (secondaryVideoSources && typeof secondaryVideoSources === 'object') {
      addDistinctManualVideoSources(secondaryVideoSources, s2List);
    }

    // --- 3. Server 3 Specific Languages (live player tracks + live extracted cache + distinct manual videoSources) ---
    const s3List: string[] = [];
    const s3CachedMeta = tertiaryServerUrl ? SmartStreamService.getCachedStreamMeta(tertiaryServerUrl) : null;
    const s3LiveTracks = [...s3DiscoveredAudioTracks];
    if (selectedServer === 'server3' && discoveredAudioTracks.length > 0) {
      discoveredAudioTracks.forEach((l) => {
        if (!s3LiveTracks.includes(l)) s3LiveTracks.push(l);
      });
    }
    if (Array.isArray(s3CachedMeta?.audioTracks)) {
      s3CachedMeta!.audioTracks.forEach((l) => {
        if (l && !s3LiveTracks.includes(l)) s3LiveTracks.push(l);
      });
    }
    s3LiveTracks.forEach((l) => addLangTo(s3List, l));
    if (tertiaryVideoSources && typeof tertiaryVideoSources === 'object') {
      addDistinctManualVideoSources(tertiaryVideoSources, s3List);
    }

    // --- 4. Server 4 Specific Languages (live player tracks + distinct manual videoSources ONLY; NEVER Admin Verify fields!) ---
    const s4List: string[] = [];
    const s4LiveTracks = [...s4DiscoveredAudioTracks];
    if (selectedServer === 'server4' && discoveredAudioTracks.length > 0) {
      discoveredAudioTracks.forEach((l) => {
        if (!s4LiveTracks.includes(l)) s4LiveTracks.push(l);
      });
    }
    s4LiveTracks.forEach((l) => addLangTo(s4List, l));
    if (quaternaryVideoSources && typeof quaternaryVideoSources === 'object') {
      addDistinctManualVideoSources(quaternaryVideoSources, s4List);
    }

    // --- 5. Server 5 Specific Languages (live player tracks + distinct manual videoSources ONLY; NEVER Admin Verify fields!) ---
    const s5List: string[] = [];
    const s5LiveTracks = [...s5DiscoveredAudioTracks];
    if (selectedServer === 'server5' && discoveredAudioTracks.length > 0) {
      discoveredAudioTracks.forEach((l) => {
        if (!s5LiveTracks.includes(l)) s5LiveTracks.push(l);
      });
    }
    s5LiveTracks.forEach((l) => addLangTo(s5List, l));
    if (quinaryVideoSources && typeof quinaryVideoSources === 'object') {
      addDistinctManualVideoSources(quinaryVideoSources, s5List);
    }

    const s6List: string[] = [];
    const s6CachedMeta = senaryServerUrl ? SmartStreamService.getCachedStreamMeta(senaryServerUrl) : null;
    s6DiscoveredAudioTracks.forEach((l) => addLangTo(s6List, l));
    if (selectedServer === 'server6') discoveredAudioTracks.forEach((l) => addLangTo(s6List, l));
    if (Array.isArray(s6CachedMeta?.audioTracks)) {
      s6CachedMeta!.audioTracks.forEach((l) => addLangTo(s6List, l));
    }
    if (senaryVideoSources && typeof senaryVideoSources === 'object') {
      addDistinctManualVideoSources(senaryVideoSources, s6List);
    }

    const s7List: string[] = [];
    const s7CachedMeta = septenaryServerUrl ? SmartStreamService.getCachedStreamMeta(septenaryServerUrl) : null;
    s7DiscoveredAudioTracks.forEach((l) => addLangTo(s7List, l));
    if (selectedServer === 'server7') discoveredAudioTracks.forEach((l) => addLangTo(s7List, l));
    if (Array.isArray(s7CachedMeta?.audioTracks)) {
      s7CachedMeta!.audioTracks.forEach((l) => addLangTo(s7List, l));
    }
    if (s7CachedMeta?.videoSources && typeof s7CachedMeta.videoSources === 'object') {
      addDistinctManualVideoSources(s7CachedMeta.videoSources, s7List);
    }
    if (septenaryVideoSources && typeof septenaryVideoSources === 'object') {
      addDistinctManualVideoSources(septenaryVideoSources, s7List);
    }

    // Always merge live audio tracks detected directly from the active playing stream
    discoveredAudioTracks.forEach((l) => addLangTo(merged, l));

    // --- 5. Content / Episode General Configured Languages (strictly excluding Admin Verify download fields) ---
    const generalLangs: string[] = [];
    const partLangs =
      (activeMoviePart as any)?.languages ||
      (currentEpisode as any)?.languages ||
      (currentEpisode as any)?.audioLanguages;
    if (Array.isArray(partLangs)) {
      partLangs.forEach((l: any) => addLangTo(generalLangs, l));
    }
    if (typeof (currentEpisode as any)?.language === 'string') {
      addLangTo(generalLangs, (currentEpisode as any).language);
    }
    if (Array.isArray(content.availableLanguages)) {
      content.availableLanguages.forEach((l) => addLangTo(generalLangs, l));
    }
    if (Array.isArray(content.languages)) {
      content.languages.forEach((l) => addLangTo(generalLangs, l));
    }
    if (Array.isArray((content as any)?.audioLanguages)) {
      (content as any).audioLanguages.forEach((l: any) => addLangTo(generalLangs, l));
    }
    if (typeof content.language === 'string') {
      addLangTo(generalLangs, content.language);
    }

    // Smart Cross-Server Attribution:
    const hasS1 = Boolean(primaryServerUrl);
    const hasS2 = Boolean(secondaryServerUrl || Object.keys(secondaryServerQualityLinks).length > 0);
    if (hasS1 && hasS2) {
      if (s1List.length > 0 && s2List.length === 0) {
        generalLangs.forEach((gl) => {
          if (!s1List.some((s1) => s1.toLowerCase() === gl.toLowerCase())) {
            addLangTo(s2List, gl);
          }
        });
      } else if (s2List.length > 0 && s1List.length === 0) {
        generalLangs.forEach((gl) => {
          if (!s2List.some((s2) => s2.toLowerCase() === gl.toLowerCase())) {
            addLangTo(s1List, gl);
          }
        });
      }
    }

    if (merged.length === 0) {
      merged.push('Hindi');
    }

    return {
      s1SpecificLanguages: s1List,
      s2SpecificLanguages: s2List,
      s3SpecificLanguages: s3List,
      s4SpecificLanguages: s4List,
      s5SpecificLanguages: s5List,
      s6SpecificLanguages: s6List,
      s7SpecificLanguages: s7List,
      availableLanguages: merged,
    };
  }, [
    s1DiscoveredAudioTracks,
    s2DiscoveredAudioTracks,
    s3DiscoveredAudioTracks,
    s4DiscoveredAudioTracks,
    s5DiscoveredAudioTracks,
    s6DiscoveredAudioTracks,
    s7DiscoveredAudioTracks,
    discoveredAudioTracks,
    selectedServer,
    primaryServerUrl,
    secondaryServerUrl,
    tertiaryServerUrl,
    quaternaryServerUrl,
    quinaryServerUrl,
    senaryServerUrl,
    septenaryServerUrl,
    secondaryServerQualityLinks,
    tertiaryServerQualityLinks,
    quaternaryServerQualityLinks,
    quinaryServerQualityLinks,
    senaryServerQualityLinks,
    septenaryServerQualityLinks,
    secondaryVideoSources,
    tertiaryVideoSources,
    quaternaryVideoSources,
    quinaryVideoSources,
    senaryVideoSources,
    septenaryVideoSources,
    playerVideoSources,
    activeMoviePart,
    currentEpisode,
    isSeries,
    isMovie,
    content.videoSources,
    content.availableLanguages,
    content.languages,
    content.language,
    (content as any)?.audioLanguages,
    (content as any)?.isAnimeSalt,
  ]);

  // Derived Streaming Languages strictly from live playback / manual streaming links (never Admin Verify data):
  const currentServerLanguages = useMemo(() => {
    const cleanBaseLang = (str: string) => str.replace(/\[.*?\]|\(.*?\)/g, '').trim().toLowerCase();
    const seen = new Set<string>();
    const deduplicated: string[] = [];

    const pushUniqueLang = (raw: string) => {
      if (!raw || typeof raw !== 'string') return;
      const trimmed = raw.trim();
      if (
        !trimmed ||
        trimmed.toLowerCase() === 'default' ||
        trimmed.toLowerCase() === 'und' ||
        trimmed.toLowerCase().startsWith('audio track')
      ) {
        return;
      }
      const normalized = ClientHlsDownloader.normalizeLanguageLabel(trimmed, trimmed) || trimmed;
      const base = cleanBaseLang(normalized);
      if (base && !seen.has(base)) {
        seen.add(base);
        deduplicated.push(normalized);
      }
    };

    const activeDiscoveredTracks =
      selectedServer === 'server7'
        ? s7DiscoveredAudioTracks
        : selectedServer === 'server6'
        ? s6DiscoveredAudioTracks
        : selectedServer === 'server5'
        ? s5DiscoveredAudioTracks
        : selectedServer === 'server4'
        ? s4DiscoveredAudioTracks
        : selectedServer === 'server3'
        ? s3DiscoveredAudioTracks
        : selectedServer === 'server2'
        ? s2DiscoveredAudioTracks
        : s1DiscoveredAudioTracks;

    const liveTracks =
      discoveredAudioTracks.length > 0
        ? discoveredAudioTracks
        : activeDiscoveredTracks.length > 0
        ? activeDiscoveredTracks
        : [];

    const activeServerSpecific =
      selectedServer === 'server7'
        ? s7SpecificLanguages
        : selectedServer === 'server6'
        ? s6SpecificLanguages
        : selectedServer === 'server5'
        ? s5SpecificLanguages
        : selectedServer === 'server4'
        ? s4SpecificLanguages
        : selectedServer === 'server3'
        ? s3SpecificLanguages
        : selectedServer === 'server2'
        ? s2SpecificLanguages
        : s1SpecificLanguages;

    if (liveTracks.length > 0) {
      liveTracks.forEach(pushUniqueLang);
    } else if (activeServerSpecific.length > 0) {
      activeServerSpecific.forEach(pushUniqueLang);
    }

    return deduplicated.length > 0 ? deduplicated : ['Original'];
  }, [s1SpecificLanguages, s2SpecificLanguages, s3SpecificLanguages, s4SpecificLanguages, s5SpecificLanguages, s6SpecificLanguages, s7SpecificLanguages, s1DiscoveredAudioTracks, s2DiscoveredAudioTracks, s3DiscoveredAudioTracks, s4DiscoveredAudioTracks, s5DiscoveredAudioTracks, s6DiscoveredAudioTracks, s7DiscoveredAudioTracks, discoveredAudioTracks, selectedServer]);

  // Robust In-Memory Language Resolution (Strictly derived without circular state setter effects)
  const effectiveActiveLanguage = useMemo(() => {
    if (activeLanguage) {
      const matchInCurrent = currentServerLanguages.find(
        (l) => l.toLowerCase().trim() === activeLanguage.toLowerCase().trim()
      );
      if (matchInCurrent) return matchInCurrent;
    }
    return currentServerLanguages[0] || 'Original';
  }, [activeLanguage, currentServerLanguages]);

  // In-Place Audio Language Selection Handler:
  // Strictly switches audio track on the current server/stream without ever jumping to another server!
  const handleUnifiedLanguageSelect = useCallback(
    (rawLang: string) => {
      const cleanLang = rawLang.replace(/\s*\[(S1|S2|S3|S4|S5)\]/i, '').trim();
      if (!cleanLang) return;

      saveProgressNow(playbackPosition, false, true);
      lastUserSelectedLangRef.current = cleanLang;
      setActiveLanguage(cleanLang);
      try {
        localStorage.setItem('maxplay_preferred_lang', cleanLang);
      } catch {}

      setToastMessage(`Audio • ${cleanLang}`);
      setTimeout(() => setToastMessage(null), 2000);
    },
    [playbackPosition]
  );

  const s1ProbeTargetUrl =
    primaryServerUrl ||
    (primaryServerQualityLinks ? Object.values(primaryServerQualityLinks).find((v) => typeof v === 'string' && v.trim()) : '') ||
    '';
  const s2ProbeTargetUrl =
    secondaryServerUrl ||
    (secondaryServerQualityLinks ? Object.values(secondaryServerQualityLinks).find((v) => typeof v === 'string' && v.trim()) : '') ||
    '';
  const s3ProbeTargetUrl =
    tertiaryServerUrl ||
    (tertiaryServerQualityLinks ? Object.values(tertiaryServerQualityLinks).find((v) => typeof v === 'string' && v.trim()) : '') ||
    '';
  const s4ProbeTargetUrl =
    quaternaryServerUrl ||
    (quaternaryServerQualityLinks ? Object.values(quaternaryServerQualityLinks).find((v) => typeof v === 'string' && v.trim()) : '') ||
    '';

  // Strictly isolate qualities per selected server — no cross-server badges ([S1]/[S2]/[S3])
  const crossServerQualities: string[] = useMemo(() => [], []);

  // Derive streaming qualities strictly from live player manifest discovery or explicit multi-file quality links (never Admin Verify metadata)
  const availableDetailQualities = useMemo(() => {
    const qSet = new Set<string>();
    const addQual = (q?: string) => {
      if (!q || typeof q !== 'string') return;
      const clean = q.trim();
      if (!clean || clean.toLowerCase() === 'auto' || clean.toLowerCase() === 'default') return;
      if (isQualityKeyString(clean)) {
        qSet.add(clean);
      }
    };

    // 1. Live discovered qualities from the active playing stream (HLS levels or live distinct MP4 variants)
    if (discoveredQualities.length > 0) {
      discoveredQualities.forEach(addQual);
    }
    const activeCachedStreamMeta = playerVideoUrl ? SmartStreamService.getCachedStreamMeta(playerVideoUrl) : null;
    if (Array.isArray(activeCachedStreamMeta?.qualities)) {
      activeCachedStreamMeta!.qualities.forEach(addQual);
    }

    // 2. Explicit per-quality links ONLY when multiple distinct video URLs exist manually (never single-URL Admin Verify dumps)
    if (playerQualityLinks && typeof playerQualityLinks === 'object') {
      const validEntries = Object.entries(playerQualityLinks).filter(
        ([, v]) => v && typeof v === 'string' && v.trim().length > 0
      );
      const distinctUrls = new Set(validEntries.map(([, v]) => String(v).trim())).size;
      if (distinctUrls > 1) {
        validEntries.forEach(([k]) => addQual(k));
      }
    }

    const sorted = Array.from(qSet).sort((a, b) => (parseInt(b, 10) || 0) - (parseInt(a, 10) || 0));
    return ['auto', ...sorted];
  }, [playerQualityLinks, discoveredQualities]);

  // Resolve all parts for the current media (episode or movie)
  const allCurrentParts = useMemo(() => {
    if (isSeries && !isMovie) {
      const seasonsList = (content.seasonsData && content.seasonsData.length > 0)
        ? content.seasonsData
        : [{ seasonNumber: 1, seasonTitle: "Season 1", episodes: content.episodesList || [] }];
      const currentSeason = seasonsList[selectedSeasonIndex] || seasonsList[0];
      const currentEp = (currentSeason?.episodes && currentSeason.episodes[selectedEpisodeIndex]) || (content.episodesList && content.episodesList[selectedEpisodeIndex]);
      if (currentEp) {
        const extraParts = Array.isArray(currentEp.videoLinks) ? currentEp.videoLinks : [];
        return [currentEp, ...extraParts];
      }
    } else if (isMovie) {
      if (content.videoLinks && Array.isArray(content.videoLinks) && content.videoLinks.length > 0) {
        return content.videoLinks;
      }
      return [{ videoSources: content.videoSources, qualityLinks: content.qualityLinks, videoUrl: content.videoUrl, duration: content.duration }];
    }
    return [];
  }, [content, isSeries, isMovie, selectedSeasonIndex, selectedEpisodeIndex]);

  // Compute cumulative timeline offsets and global duration across all parts
  const { partOffsets, totalEpisodeDuration } = useMemo(() => {
    const offsets: number[] = [];
    let running = 0;
    for (let i = 0; i < allCurrentParts.length; i++) {
      offsets.push(running);
      const pKey = isMovie ? `movie_p${i}` : `s${selectedSeasonIndex}_e${selectedEpisodeIndex}_p${i}`;
      const savedDuration = partProgressMap[pKey]?.duration || allCurrentParts[i]?.duration || (allCurrentParts.length === 1 ? content.duration : 0) || 0;
      running += savedDuration;
    }
    return {
      partOffsets: offsets,
      totalEpisodeDuration: running > 0 ? running : undefined
    };
  }, [allCurrentParts, isMovie, selectedSeasonIndex, selectedEpisodeIndex, partProgressMap, content.duration]);

  const activePartOffset = partOffsets[selectedPartIndex] || 0;

  const handleDurationUpdate = useCallback((dur: number) => {
    if (dur > 0) {
      const curState = stateRefs.current;
      const currentPart = curState.partProgressMap[curState.currentPartKey];
      if (!currentPart?.duration || Math.abs(currentPart.duration - dur) > 1) {
        setPartProgressMap(prev => ({
          ...prev,
          [curState.currentPartKey]: {
            ...(prev[curState.currentPartKey] || {
              time: curState.playbackPosition,
              language: curState.activeLanguage,
              quality: curState.activeQuality,
              updatedAt: Date.now()
            }),
            duration: dur
          }
        }));
      }
    }
  }, []);

  const handleGlobalSeek = useCallback((targetGlobalTime: number) => {
    const boundedGlobal = Math.max(0, targetGlobalTime);

    if (allCurrentParts.length <= 1) {
      setPlaybackPosition(boundedGlobal);
      saveProgressNow(boundedGlobal, false, false);
      return;
    }

    let targetIdx = 0;
    for (let i = allCurrentParts.length - 1; i >= 0; i--) {
      if (boundedGlobal >= (partOffsets[i] || 0)) {
        targetIdx = i;
        break;
      }
    }

    const localTime = Math.max(0, boundedGlobal - (partOffsets[targetIdx] || 0));

    if (targetIdx === selectedPartIndex) {
      setPlaybackPosition(localTime);
      saveProgressNow(localTime, false, false);
    } else {
      // Cross-part switch (e.g. -10s rewind from Part 2 into Part 1, or +10s forward from Part 1 into Part 2)
      const newPartKey = isMovie ? `movie_p${targetIdx}` : `s${selectedSeasonIndex}_e${selectedEpisodeIndex}_p${targetIdx}`;
      const saved = partProgressMap[newPartKey];
      
      setSelectedPartIndex(targetIdx);
      setPlaybackPosition(localTime);
      
      // Carry over current preferences instead of reverting to part's old saved preferences
      if (saved?.language && !activeLanguage) setActiveLanguage(saved.language);
      if (saved?.quality && !activeQuality) setActiveQuality(saved.quality);

      const curState = stateRefs.current;
      const targetDuration = curState.partProgressMap[newPartKey]?.duration || allCurrentParts[targetIdx]?.duration || 0;
      const updatedPartMap = {
        ...curState.partProgressMap,
        [newPartKey]: {
          ...(curState.partProgressMap[newPartKey] || {}),
          time: localTime,
          duration: targetDuration,
          language: saved?.language || curState.activeLanguage,
          quality: saved?.quality || curState.activeQuality,
          updatedAt: Date.now()
        }
      };

      setPartProgressMap(updatedPartMap);

      const progressPayload = {
        contentId: curState.content.id,
        title: curState.content.title,
        thumbnailUrl: curState.content.posterUrl || curState.content.backdropUrl || '',
        type: curState.isMovie ? 'movie' : (curState.content.type || 'anime'),
        seasonIndex: curState.selectedSeasonIndex,
        episodeIndex: curState.selectedEpisodeIndex,
        partIndex: targetIdx,
        activeLanguage: saved?.language || curState.activeLanguage,
        activeQuality: saved?.quality || curState.activeQuality,
        currentTime: localTime,
        watchedSeconds: localTime,
        duration: targetDuration,
        percentWatched: targetDuration > 0 ? Math.min(100, Math.round((localTime / targetDuration) * 100)) : 0,
        currentEpisode: curState.selectedEpisodeIndex + 1,
        totalEpisodes: curState.content.seasonsData?.[curState.selectedSeasonIndex]?.episodes?.length || curState.content.episodesList?.length || 1,
        partKey: newPartKey,
        partProgressMap: updatedPartMap,
        lastWatchedAt: new Date().toISOString()
      };

      try {
        if (curState.user?.uid) {
          localStorage.setItem(`maxplay_progress_${curState.user.uid}_${curState.content.id}`, JSON.stringify(progressPayload));
          saveUserProgress(curState.user.uid, curState.content.id, progressPayload).catch(console.warn);
        }
        localStorage.setItem(`maxplay_progress_${curState.content.id}`, JSON.stringify(progressPayload));
      } catch (e) {
        console.warn('Seek save error:', e);
      }
    }
  }, [allCurrentParts, isMovie, selectedSeasonIndex, selectedEpisodeIndex, partOffsets, selectedPartIndex, partProgressMap]);

  // Automatic Server Fallback handler (auto-switch server1 -> server2 -> server3 -> server4 -> server5 -> server6 -> server7)
  const handleAutomaticServerFallback = useCallback((failedServer: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7', reason: string) => {
    console.warn(`[ContentDetailScreen] Stream failure on ${failedServer}: ${reason}. Attempting fallback...`);
    const chain: Array<{ id: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7'; has: boolean; label: string }> = [
      { id: 'server2', has: Boolean(secondaryServerUrl || Object.keys(secondaryServerQualityLinks).length > 0), label: 'Server 2 (High Speed)' },
      { id: 'server3', has: Boolean(tertiaryServerUrl || Object.keys(tertiaryServerQualityLinks).length > 0), label: 'Server 3' },
      { id: 'server4', has: Boolean(quaternaryServerUrl || Object.keys(quaternaryServerQualityLinks).length > 0), label: 'Server 4' },
      { id: 'server5', has: Boolean(quinaryServerUrl || Object.keys(quinaryServerQualityLinks).length > 0 || hasAnyValidLinkInSources(quinaryVideoSources)), label: 'Server 5' },
      { id: 'server6', has: Boolean(senaryServerUrl || Object.keys(senaryServerQualityLinks).length > 0 || hasAnyValidLinkInSources(senaryVideoSources)), label: 'Server 6 (7Reels)' },
      { id: 'server7', has: Boolean(septenaryServerUrl || Object.keys(septenaryServerQualityLinks).length > 0 || hasAnyValidLinkInSources(septenaryVideoSources)), label: 'Server 7 (ToonPlay)' },
    ];
    const order = ['server1', 'server2', 'server3', 'server4', 'server5', 'server6', 'server7'];
    const failedIdx = order.indexOf(failedServer);
    const nextCandidate = chain.find((c) => c.has && order.indexOf(c.id) > failedIdx);
    if (nextCandidate) {
      setToastMessage(`Switching to ${nextCandidate.label}...`);
      setTimeout(() => setToastMessage(null), 3500);
      handleSelectServer(nextCandidate.id);
    }
  }, [secondaryServerUrl, secondaryServerQualityLinks, tertiaryServerUrl, tertiaryServerQualityLinks, quaternaryServerUrl, quaternaryServerQualityLinks, quinaryServerUrl, quinaryServerQualityLinks, quinaryVideoSources, senaryServerUrl, senaryServerQualityLinks, senaryVideoSources, septenaryServerUrl, septenaryServerQualityLinks, septenaryVideoSources, handleSelectServer]);


  // Derive season options for Solo Leveling System selector
  const seasonOptions = useMemo(() => {
    if (content.seasonsData && content.seasonsData.length > 0) {
      return content.seasonsData.map((s, idx) => ({
        index: idx,
        title: s.seasonTitle || s.title || `Season ${idx + 1}`,
        episodesCount: s.episodes?.length || 0,
      }));
    }
    return [{
      index: 0,
      title: 'Season 1',
      episodesCount: content.episodesList?.length || 1,
    }];
  }, [content.seasonsData, content.episodesList]);

  // Merge Firestore items with 30 curated recommendation items to guarantee 10 rows (3 items per row = 30 cards)
  const recommendationGrid = useMemo(() => {
    const combined: ContentItem[] = [];
    const seenIds = new Set<string>();
    
    // 1. Add other catalog items (excluding current content)
    for (const item of catalogItems) {
      if (item.id !== content.id && !seenIds.has(item.id)) {
        seenIds.add(item.id);
        combined.push(item);
      }
    }

    // 2. Add curated items to fill up to 30 cards (10 rows of 3)
    for (const curated of CURATED_RECOMMENDATIONS) {
      if (!seenIds.has(curated.id!)) {
        seenIds.add(curated.id!);
        combined.push({
          id: curated.id!,
          title: curated.title || 'Featured Title',
          type: curated.type || (isMovie ? 'movie' : 'anime'),
          description: curated.description || 'Watch now on MaxPlay with high quality streaming.',
          posterUrl: curated.posterUrl || '',
          backdropUrl: curated.backdropUrl || curated.posterUrl || '',
          rating: curated.rating || 9.2,
          year: curated.year || 2024,
          country: curated.country || 'Japan',
          genres: curated.genres || ['Action', 'Supernatural'],
          videoUrl: curated.videoUrl || 'https://media.w3.org/2010/05/sintel/trailer.mp4',
          uploader: curated.uploader || { name: 'MaxPlay Admin', verified: true },
          duration: 1440,
          mature: false,
          seasons: 1,
          episodes: 12
        } as ContentItem);
      }
    }

    // Return exactly minimum 30 cards (10 rows of 3)
    return combined.slice(0, 30);
  }, [catalogItems, content.id, isMovie]);

  // --- Handlers ---
  const handleMyListToggle = async () => {
    if (!user) {
      setToastMessage('Please sign in to add to My List');
      setTimeout(() => setToastMessage(null), 2500);
      return;
    }
    await toggleMyListItem(user.uid, content.id, isMyList);
    setToastMessage(!isMyList ? 'Added to My List' : 'Removed from My List');
    setTimeout(() => setToastMessage(null), 2000);
  };

  const handleDownloadAction = () => {
    if (onStartDownload && content) {
      onStartDownload(content);
      setToastMessage('Download queued');
      setTimeout(() => setToastMessage(null), 2500);
    } else {
      setToastMessage('Download ready');
      setTimeout(() => setToastMessage(null), 2000);
    }
  };

  const handleShare = async () => {
    const shareTitle = content.title || 'MaxPlay';
    const configuredAppLink = (shareDownloadUrl || apkDownloadUrl || '').trim();

    const typeLabel = (content.type || 'movie').toUpperCase();
    const ratingLabel = content.rating ? `⭐ ${content.rating}` : '';
    const yearLabel = content.year ? `📅 ${content.year}` : '';
    const metaRow = [typeLabel, ratingLabel, yearLabel].filter(Boolean).join(' • ');
    const genresRow = Array.isArray(content.genres) && content.genres.length > 0
      ? `🎭 ${content.genres.slice(0, 3).join(', ')}`
      : '';

    const shareCardLines = [
      `🎬 *${shareTitle}*`,
      metaRow,
      genresRow,
      '',
      `🍿 Aap yahan par *${shareTitle}* full HD mein dekh sakte hain!`,
      ...(configuredAppLink
        ? [`📲 Download MaxPlay Official App:`, configuredAppLink]
        : [`📲 Watch now on MaxPlay Official App`]),
    ].filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''));

    const shareText = shareCardLines.join('\n');

    // 1. Native Android Share Sheet inside APK (pass empty url so shareText lines stay cleanly separated)
    if (NativeBridgeService.shareContentNative(shareTitle, shareText, '')) {
      return;
    }

    // 2. Web Share API (with optional poster image card attachment when supported)
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        let sharedWithPoster = false;
        const posterImgUrl = content.posterUrl || content.backdropUrl;
        if (posterImgUrl && typeof navigator.canShare === 'function') {
          try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 1800);
            const resp = await fetch(posterImgUrl, { signal: controller.signal, mode: 'cors' });
            clearTimeout(timeoutId);
            if (resp.ok) {
              const blob = await resp.blob();
              if (blob.size > 0 && blob.type.startsWith('image/')) {
                const ext = blob.type.includes('png') ? 'png' : 'jpg';
                const safeName = shareTitle.replace(/[^a-z0-9]/gi, '_').toLowerCase() || 'maxplay_poster';
                const posterFile = new File([blob], `${safeName}.${ext}`, { type: blob.type });
                if (navigator.canShare({ files: [posterFile] })) {
                  await navigator.share({
                    title: `${shareTitle} | MaxPlay`,
                    text: shareText,
                    files: [posterFile],
                  });
                  sharedWithPoster = true;
                }
              }
            }
          } catch {
            // CORS or network timeout on poster fetch — fall back to standard share below
          }
        }

        if (!sharedWithPoster) {
          await navigator.share({
            title: `${shareTitle} | MaxPlay`,
            text: shareText,
          });
        }
        return;
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }

    // 3. Reliable Clipboard + Fallback Copy with Toast
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(shareText);
        copied = true;
      }
    } catch {}

    if (!copied) {
      try {
        const textArea = document.createElement('textarea');
        textArea.value = shareText;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textArea);
      } catch {}
    }

    setToastMessage('Share card & Watch link copied!');
    setTimeout(() => setToastMessage(null), 2400);
  };

  const scrollToTopIfNotFullscreen = () => {
    const isFs = Boolean(
      (window as any).__isMaxPlayPlayerFullscreen ||
      document.fullscreenElement ||
      (document as any).webkitFullscreenElement ||
      (document as any).mozFullScreenElement
    );
    if (!isFs) {
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleNextEpisode = () => {
    userExplicitlyChoseEpisodeRef.current = true;
    // 1. In Movie Mode
    if (isMovie) {
      if (selectedPartIndex + 1 < movieTotalParts) {
        const nextPartIdx = selectedPartIndex + 1;
        setSelectedPartIndex(nextPartIdx);
        const nextKey = `movie_p${nextPartIdx}`;
        const saved = partProgressMap[nextKey];
        // UNIFIED CONTINUOUS STREAM: always start next part at 0s
        setPlaybackPosition(0);
        // Carry over current language/quality instead of overriding unless missing
        if (saved?.language && !activeLanguage) setActiveLanguage(saved.language);
        if (saved?.quality && !activeQuality) setActiveQuality(saved.quality);
        scrollToTopIfNotFullscreen();
      }
      return;
    }

    // 2. In Series / Anime Mode: Next Part within same episode
    if (selectedPartIndex + 1 < currentEpisodePartsCount) {
      const nextPartIdx = selectedPartIndex + 1;
      setSelectedPartIndex(nextPartIdx);
      const nextKey = `s${selectedSeasonIndex}_e${selectedEpisodeIndex}_p${nextPartIdx}`;
      const saved = partProgressMap[nextKey];
      // UNIFIED CONTINUOUS STREAM: always start next part at 0s
      setPlaybackPosition(0);
      // Carry over current language/quality instead of overriding unless missing
      if (saved?.language && !activeLanguage) setActiveLanguage(saved.language);
      if (saved?.quality && !activeQuality) setActiveQuality(saved.quality);
      scrollToTopIfNotFullscreen();
      return;
    }

    // Next Episode
    const seasonsList = (content.seasonsData && content.seasonsData.length > 0) 
      ? content.seasonsData 
      : [{ seasonNumber: 1, seasonTitle: "Season 1", episodes: content.episodesList || [] }];

    const season = seasonsList[selectedSeasonIndex];
    if (season?.episodes && season.episodes.length > selectedEpisodeIndex + 1) {
      const nextEpIdx = selectedEpisodeIndex + 1;
      maxWatchedEpisodeRef.current = Math.max(maxWatchedEpisodeRef.current, nextEpIdx);
      setSelectedEpisodeIndex(nextEpIdx);
      setSeasonEpisodeMap(prev => ({ ...prev, [selectedSeasonIndex]: nextEpIdx }));
      setSelectedPartIndex(0);
      const nextKey = `s${selectedSeasonIndex}_e${nextEpIdx}_p0`;
      const saved = partProgressMap[nextKey];
      setPlaybackPosition(saved?.time || 0);
      if (saved?.language) setActiveLanguage(saved.language);
      if (saved?.quality) setActiveQuality(saved.quality);
      setUserInitiatedPlayTrigger(Date.now());
      scrollToTopIfNotFullscreen();
    } else if (seasonsList.length > selectedSeasonIndex + 1) {
      const nextSeasonIdx = selectedSeasonIndex + 1;
      setSelectedSeasonIndex(nextSeasonIdx);
      setSelectedEpisodeIndex(0);
      setSeasonEpisodeMap(prev => ({ ...prev, [nextSeasonIdx]: 0 }));
      setSelectedPartIndex(0);
      const nextKey = `s${nextSeasonIdx}_e0_p0`;
      const saved = partProgressMap[nextKey];
      setPlaybackPosition(saved?.time || 0);
      if (saved?.language) setActiveLanguage(saved.language);
      if (saved?.quality) setActiveQuality(saved.quality);
      setUserInitiatedPlayTrigger(Date.now());
      scrollToTopIfNotFullscreen();
    }
  };

  const lastProgressPulseRef = useRef<number>(0);
  const handleProgress = (time: number, isFinished?: boolean, totalDuration?: number) => {
    const now = Date.now();
    if (isFinished || (now - lastProgressPulseRef.current >= 1500) || Math.abs(time - playbackPosition) >= 2) {
      lastProgressPulseRef.current = now;
      saveProgressNow(time, isFinished, false, totalDuration);
    }
  };

  const handleCommentButtonPress = () => {
    setActiveTab('comments');
    setTimeout(() => {
      commentsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 100);
  };

  const submitComment = async () => {
    if (!user) {
      alert('Please log in to post a comment.');
      return;
    }
    if (!newComment.trim()) return;
    setIsSubmittingComment(true);
    try {
      const authorName = user.displayName || user.email?.split('@')[0] || 'User';
      const commentText = newComment.trim();
      
      const optimisticComment = {
        id: `opt-${Date.now()}`,
        contentId: content.id,
        userId: user.uid,
        username: authorName,
        avatarUrl: user.photoURL || '',
        text: commentText,
        time: 'Just now',
        likes: 0,
        likedBy: [],
        replies: [],
        createdAt: new Date().toISOString()
      };
      setComments(prev => [optimisticComment, ...prev]);
      setNewComment('');

      await addCommentToContent(content.id, { uid: user.uid, displayName: authorName, photoURL: user.photoURL || '' }, commentText);
    } catch (e) {
      console.error(e);
      alert('Failed to post comment. Please try again.');
    } finally {
      setIsSubmittingComment(false);
    }
  };

  const handleLikeComment = async (commentId: string) => {
    if (!user) {
      alert('Please login to like comments.');
      return;
    }
    await toggleCommentLike(content.id, commentId, user.uid);
  };

  const handleLikeReply = async (commentId: string, replyId: string) => {
    if (!user) {
      alert('Please login to like replies.');
      return;
    }
    await toggleReplyLike(content.id, commentId, replyId, user.uid);
  };

  const handleReplyComment = async (commentId: string, replyText: string, replyToUsername?: string) => {
    if (!user) {
      alert('Please sign in to reply to comments.');
      return;
    }
    if (!replyText || !replyText.trim()) return;

    const authorName = user.displayName || user.email?.split('@')[0] || 'User';
    const cleanText = replyText.trim();
    
    // Optimistic reply creation
    const optimisticReply: CommentReplyItem = {
      id: `reply-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      commentId,
      userId: user.uid,
      username: authorName,
      avatarUrl: user.photoURL || '',
      replyToUsername: replyToUsername || undefined,
      text: cleanText,
      time: 'Just now',
      likes: 0,
      likedBy: [],
      createdAt: new Date().toISOString()
    };

    setComments(prev => prev.map(c => {
      if (c.id === commentId) {
        return {
          ...c,
          replies: [...(c.replies || []), optimisticReply]
        };
      }
      return c;
    }));

    try {
      await addReplyToComment(
        content.id, 
        commentId, 
        { uid: user.uid, displayName: authorName, photoURL: user.photoURL || '' }, 
        cleanText, 
        replyToUsername
      );
    } catch (err) {
      console.error('Failed to post reply:', err);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (!user) return;
    setComments(prev => prev.filter(c => c.id !== commentId));
    try {
      await deleteCommentFromContent(content.id, commentId, user.uid);
    } catch (e) {
      console.error('Error deleting comment:', e);
    }
  };

  const handleDeleteReply = async (commentId: string, replyId: string) => {
    if (!user) return;
    setComments(prev => prev.map(c => {
      if (c.id === commentId) {
        return {
          ...c,
          replies: (c.replies || []).filter(r => r.id !== replyId)
        };
      }
      return c;
    }));
    try {
      await deleteReplyFromComment(content.id, commentId, replyId, user.uid);
    } catch (e) {
      console.error('Error deleting reply:', e);
    }
  };

  // Predefined Community Moderation Categories that map directly to admin portal
  const REPORT_CATEGORIES = [
    { id: 'spoiler', label: 'Major Spoiler', desc: 'Reveals important plot, story twists, or climax' },
    { id: 'hate_speech', label: 'Hate Speech & Harassment', desc: 'Attacks on identity, bullying, slurs, or threats' },
    { id: 'abusive', label: 'Abusive / Vulgar Language', desc: 'Offensive language, excessive profanity, or toxic behavior' },
    { id: 'spam', label: 'Spam & Promo', desc: 'Promotional links, scams, adverts, or repetitive text' },
    { id: 'misinformation', label: 'Misinformation', desc: 'Fake news, rumors, or intentionally false claims' },
    { id: 'other', label: 'Policy Violation', desc: 'Other violations of platform community guidelines' }
  ];

  const handleReportComment = (targetComment: CommentItem, targetReply?: CommentReplyItem) => {
    if (!user) {
      setToastMessage('Please sign in to report a comment');
      setTimeout(() => setToastMessage(null), 2500);
      return;
    }
    setReportingTarget({ comment: targetComment, reply: targetReply });
    setReportCategory('spoiler');
    setReportReasonDetails('');
    setReportModalOpen(true);
  };

  const handleConfirmSubmitReport = async () => {
    if (!reportingTarget || !user || !content) return;
    setIsSubmittingReport(true);
    try {
      const activeText = reportingTarget.reply ? reportingTarget.reply.text : reportingTarget.comment.text;
      const authorId = reportingTarget.reply ? reportingTarget.reply.userId : reportingTarget.comment.userId;
      const authorName = reportingTarget.reply ? reportingTarget.reply.username : reportingTarget.comment.username;
      const authorAvatar = reportingTarget.reply ? reportingTarget.reply.avatarUrl : reportingTarget.comment.avatarUrl;
      const catObj = REPORT_CATEGORIES.find(c => c.id === reportCategory);

      await submitCommentReport({
        commentId: reportingTarget.comment.id,
        replyId: reportingTarget.reply?.id,
        commentText: activeText,
        commentAuthorId: authorId || 'unknown',
        commentAuthorName: authorName || 'Unknown User',
        commentAuthorAvatar: authorAvatar,
        contentId: content.id,
        contentTitle: content.title,
        contentPosterUrl: content.posterUrl || content.backdropUrl,
        contentType: content.type,
        reportedByUserId: user.uid,
        reportedByUserName: user.displayName || user.email?.split('@')[0] || 'User',
        reportedByUserEmail: user.email || '',
        category: reportCategory,
        reasonText: catObj?.label || reportCategory,
        details: reportReasonDetails.trim() || undefined
      });

      setReportModalOpen(false);
      setReportingTarget(null);
      setToastMessage('Report submitted to moderation queue. Thank you!');
      setTimeout(() => setToastMessage(null), 3000);
    } catch (err) {
      console.error('Failed to submit report:', err);
      setToastMessage('Failed to submit report. Please try again.');
      setTimeout(() => setToastMessage(null), 3000);
    } finally {
      setIsSubmittingReport(false);
    }
  };

  const posterOrBackdrop = content.backdropUrl || content.posterUrl;

  // Format display metadata accurately according to mode
  const contentTypeLabel = isMovie ? 'MOVIE' : (content.type === 'anime' ? 'ANIME' : 'SERIES');
  const ratingValue = content.rating ? content.rating.toFixed(1) : '8.1';
  const releaseYear = content.year || 2023;
  const countryName = content.country || 'Japan';
  const seasonsCount = content.seasonsData?.length || (isSeries && !isMovie ? 1 : 0);

  // Helper formatting for timestamps
  const formatTime = (seconds: number) => {
    if (!seconds || isNaN(seconds) || seconds <= 0) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const hrs = Math.floor(mins / 60);
    if (hrs > 0) {
      const remMins = mins % 60;
      return `${hrs}:${remMins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const getGenreEmoji = (genre: string) => {
    const g = genre.toLowerCase();
    if (g.includes('action')) return '🔥';
    if (g.includes('advent')) return '⚔️';
    if (g.includes('fant')) return '🔮';
    if (g.includes('isekai')) return '⚔️';
    if (g.includes('magic')) return '✨';
    if (g.includes('sci') || g.includes('space')) return '🚀';
    if (g.includes('rom')) return '❤️';
    if (g.includes('com')) return '😆';
    if (g.includes('horr')) return '👻';
    if (g.includes('dram')) return '🎭';
    if (g.includes('mys') || g.includes('crime')) return '🕵️';
    if (g.includes('super')) return '🌟';
    if (g.includes('fight') || g.includes('martial')) return '🥋';
    return '🎬';
  };

  const genreList = useMemo(() => {
    if (content.genres && content.genres.length > 0) return content.genres;
    return ['Action', 'Adventure', 'Fantasy', 'Isekai', 'Magic'];
  }, [content.genres]);

  // Current active stream/part total duration
  const activePartDuration = useMemo(() => {
    const pData = partProgressMap[currentPartKey];
    if (pData?.duration && pData.duration > 0) return pData.duration;
    if (content.duration && content.duration > 0) return content.duration;
    return 1440; // 24 mins default fallback
  }, [partProgressMap, currentPartKey, content.duration]);

  // Global Multi-Part Cumulative Playback Position (e.g. Part 1 at 10m + Part 2 at 1s = 10:01)
  const globalPlaybackPosition = useMemo(() => {
    const curOffset = selectedPartIndex < partOffsets.length ? (partOffsets[selectedPartIndex] || 0) : 0;
    return curOffset + (playbackPosition || 0);
  }, [partOffsets, selectedPartIndex, playbackPosition]);

  // Global Total Duration across all parts (e.g. Part 1 (10m) + Part 2 (10m) = 20m)
  const globalTotalDuration = useMemo(() => {
    if (totalEpisodeDuration && totalEpisodeDuration > 0) return totalEpisodeDuration;
    if (allCurrentParts.length > 1) {
      const lastPartIdx = allCurrentParts.length - 1;
      const lastKey = isMovie ? `movie_p${lastPartIdx}` : `s${selectedSeasonIndex}_e${selectedEpisodeIndex}_p${lastPartIdx}`;
      const lastDuration = partProgressMap[lastKey]?.duration || allCurrentParts[lastPartIdx]?.duration || (content.duration || 1440);
      return (partOffsets[lastPartIdx] || 0) + lastDuration;
    }
    return activePartDuration;
  }, [totalEpisodeDuration, allCurrentParts, isMovie, selectedSeasonIndex, selectedEpisodeIndex, partProgressMap, content.duration, partOffsets, activePartDuration]);

  // Ultra-accurate continuous progress percentage across the entire movie/episode
  const resumePercent = useMemo(() => {
    if (!globalPlaybackPosition || globalPlaybackPosition <= 3 || globalTotalDuration <= 0) return 0;
    return Math.min(100, Math.max(1, Math.round((globalPlaybackPosition / globalTotalDuration) * 100)));
  }, [globalPlaybackPosition, globalTotalDuration]);

  // Clean Language Label for Movie Banner
  const displayLangTag = effectiveActiveLanguage ? effectiveActiveLanguage.replace(/\(Sub\)/i, '').replace(/Dub/i, '').trim() : 'Hindi';

  // Dynamic Quality / Format resolution (Zero Hardcoded values)
  const displayQualityTag = useMemo(() => {
    if (activeQuality && activeQuality !== 'auto') {
      return activeQuality.toUpperCase();
    }
    if (content.qualityLinks && Object.keys(content.qualityLinks).length > 0) {
      const keys = Object.keys(content.qualityLinks);
      if (keys.some(k => k.toLowerCase().includes('4k') || k.toLowerCase().includes('2160'))) return '4K';
      if (keys.some(k => k.toLowerCase().includes('1080'))) return '1080P FHD';
      if (keys.some(k => k.toLowerCase().includes('720'))) return '720P HD';
      return keys[0].toUpperCase();
    }
    if (content.videoSources && Object.keys(content.videoSources).length > 0) {
      const firstLangSources = Object.values(content.videoSources)[0];
      if (firstLangSources && typeof firstLangSources === 'object') {
        const qKeys = Object.keys(firstLangSources);
        if (qKeys.some(k => k.toLowerCase().includes('4k') || k.toLowerCase().includes('2160'))) return '4K';
        if (qKeys.some(k => k.toLowerCase().includes('1080'))) return '1080P FHD';
        if (qKeys.some(k => k.toLowerCase().includes('720'))) return '720P HD';
        if (qKeys.length > 0) return qKeys[0].toUpperCase();
      }
    }
    return content.category?.toUpperCase() || 'HD';
  }, [activeQuality, content.qualityLinks, content.videoSources, content.category]);

  // Smart episode selector: automatically resumes from the user's active multi-part & timestamp
  const handleSelectEpisode = useCallback((idx: number) => {
    userExplicitlyChoseEpisodeRef.current = true;
    maxWatchedEpisodeRef.current = Math.max(maxWatchedEpisodeRef.current, idx);
    saveProgressNow(playbackPosition, false, true);
    setSelectedEpisodeIndex(idx);
    setSeasonEpisodeMap(prev => ({ ...prev, [selectedSeasonIndex]: idx }));

    let targetPart = 0;
    let targetKey = `s${selectedSeasonIndex}_e${idx}_p0`;
    let targetSaved = partProgressMap[targetKey];

    // Check if user previously watched a later part (p1, p2...) with more recent progress
    for (let p = 1; p < 10; p++) {
      const pKey = `s${selectedSeasonIndex}_e${idx}_p${p}`;
      const pSaved = partProgressMap[pKey];
      if (pSaved && (pSaved.time > 0 || (pSaved.updatedAt || 0) > (targetSaved?.updatedAt || 0))) {
        targetPart = p;
        targetKey = pKey;
        targetSaved = pSaved;
      }
    }

    setSelectedPartIndex(targetPart);
    setPlaybackPosition(targetSaved?.time || 0);
    if (targetSaved?.language) setActiveLanguage(targetSaved.language);
    if (targetSaved?.quality) setActiveQuality(targetSaved.quality);
    setUserInitiatedPlayTrigger(Date.now());
    scrollToTopIfNotFullscreen();
  }, [playbackPosition, selectedSeasonIndex, partProgressMap, saveProgressNow]);

  const saveProgressOnLeave = useCallback(() => {
    try {
      if (!content) return;
      const activeState = (window as any).__maxplayActivePlaybackState;
      const resumeSec = Math.max(Number(activeState?.currentTime) || 0, playbackPosition || 0);
      if (resumeSec > 0) {
        saveProgressNow(resumeSec, false, true);
      }
    } catch {}
  }, [content, playbackPosition, saveProgressNow]);

  const handleBackWithMiniplayer = useCallback(() => {
    try {
      saveProgressOnLeave();
    } catch {}
    try {
      (window as any).__maxplayActivePlaybackState = null;
    } catch {}
    onBack();
  }, [saveProgressOnLeave, onBack]);

  useEffect(() => {
    const onHardwarePop = () => {
      saveProgressOnLeave();
    };
    window.addEventListener('MAXPLAY_POP_STACK_HOME', onHardwarePop, { capture: true });
    window.addEventListener('MAXPLAY_POP_STACK_SEARCH', onHardwarePop, { capture: true });
    window.addEventListener('MAXPLAY_POP_STACK_ANIME', onHardwarePop, { capture: true });
    window.addEventListener('MAXPLAY_POP_STACK_ME', onHardwarePop, { capture: true });
    return () => {
      window.removeEventListener('MAXPLAY_POP_STACK_HOME', onHardwarePop, { capture: true });
      window.removeEventListener('MAXPLAY_POP_STACK_SEARCH', onHardwarePop, { capture: true });
      window.removeEventListener('MAXPLAY_POP_STACK_ANIME', onHardwarePop, { capture: true });
      window.removeEventListener('MAXPLAY_POP_STACK_ME', onHardwarePop, { capture: true });
    };
  }, [saveProgressOnLeave]);

  return (
    <div className="relative flex flex-col h-full w-full overflow-hidden bg-[#09090b]">
      {/* 1. Sticky/Pinned Video Player Area at Top */}
      <div 
        className={
          isNativePipActive
            ? "fixed inset-0 z-[9999] w-screen h-screen bg-black overflow-hidden"
            : "relative w-full bg-black shrink-0 z-40 shadow-2xl overflow-hidden"
        } 
        style={
          isNativePipActive
            ? { width: '100vw', height: '100vh', maxHeight: undefined }
            : { aspectRatio: '16/9', maxHeight: '42vh' }
        }
      >
        {/* Soft atmospheric background ambient halo */}
        <div 
          className="absolute -top-14 -left-12 w-80 h-80 rounded-full bg-purple-600/25 blur-3xl pointer-events-none -z-10" 
        />
        <div 
          className="absolute -top-14 -right-12 w-80 h-80 rounded-full bg-indigo-600/20 blur-3xl pointer-events-none -z-10" 
        />
        <div 
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-40 bg-rose-500/10 blur-3xl pointer-events-none -z-10" 
        />

        {/* Resuming Progress Cloud Sync Skeleton Shimmer */}
        {isCloudResumeChecking && !initialSavedData && (
          <div className="absolute inset-0 z-50 bg-[#09090b] flex flex-col justify-between p-4 select-none">
            {/* Shimmering Player Area */}
            <div className="relative w-full aspect-video rounded-2xl bg-[#14141B] overflow-hidden border border-white/5">
              <div className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent animate-shimmer" />
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
                <div className="h-1.5 w-32 rounded-full bg-purple-500/30 overflow-hidden">
                  <div className="h-full w-1/2 bg-[#A855F7] animate-pulse rounded-full" />
                </div>
                <span className="text-[11px] font-semibold text-purple-300 tracking-wide">
                  Restoring progress...
                </span>
              </div>
            </div>
            {/* Shimmering Details Row */}
            <div className="flex flex-col gap-3 py-4">
              <div className="relative h-6 w-3/5 rounded-lg bg-[#181822] overflow-hidden">
                <div className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent animate-shimmer" />
              </div>
              <div className="relative h-4 w-2/5 rounded bg-[#181822] overflow-hidden">
                <div className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent animate-shimmer" />
              </div>
            </div>
          </div>
        )}
        
        {(() => {
          if (isCloudResumeChecking && !initialSavedData) {
            return null;
          }

          const currentPlayerSkipMarkers = isMovie 
            ? (activeMoviePart?.skipMarkers || (activeMoviePart as any)?.skip_markers || content.skipMarkers || (content as any).skip_markers || {
                introStart: (content as any).introStart || (content as any).intro_start,
                introEnd: (content as any).introEnd || (content as any).intro_end,
                outroStart: (content as any).outroStart || (content as any).outro_start,
                outroEnd: (content as any).outroEnd || (content as any).outro_end,
                creditsStart: (content as any).creditsStart || (content as any).credits_start,
                creditsEnd: (content as any).creditsEnd || (content as any).credits_end,
              })
            : ((content.seasonsData && content.seasonsData[selectedSeasonIndex]?.episodes?.[selectedEpisodeIndex]?.skipMarkers) 
               || (content.seasonsData && (content.seasonsData[selectedSeasonIndex]?.episodes?.[selectedEpisodeIndex] as any)?.skip_markers)
               || (content.episodesList && content.episodesList[selectedEpisodeIndex]?.skipMarkers)
               || (content.episodesList && (content.episodesList[selectedEpisodeIndex] as any)?.skip_markers));
               
          return (
            <InlinePlayer
              key={content.id}
              contentId={content.id}
              streamKey={`${content.id}-${currentPartKey}`}
              videoUrl={playerVideoUrl}
              qualityLinks={playerQualityLinks}
              videoSources={playerVideoSources}
              availableLanguages={currentServerLanguages}
              chunks={playerChunks}
              skipMarkers={currentPlayerSkipMarkers}
              isSmartHls={Boolean(content.isSmartHls || (currentEpisode as any)?.isSmartHls || (activeMoviePart as any)?.isSmartHls || secondaryServerUrl || tertiaryServerUrl || quaternaryServerUrl || quinaryServerUrl)}
              posterUrl={posterOrBackdrop}
              title={playerTitle || 'Video'}
              initialTime={playbackPosition}
              autoPlay={true}
              userInitiatedPlayTrigger={userInitiatedPlayTrigger}
              onPlaybackErrorFallback={handleAutomaticServerFallback}
              timeOffset={activePartOffset}
              globalDuration={totalEpisodeDuration}
              verifiedDuration={
                (currentEpisode as any)?.verifiedDuration ||
                (content as any)?.verifiedDuration ||
                (typeof (content as any)?.duration === 'string' ? (content as any)?.duration : undefined)
              }
              onGlobalSeek={allCurrentParts.length > 1 ? handleGlobalSeek : undefined}
              activeLanguage={effectiveActiveLanguage}
              activeQuality={activeQuality}
              selectedServer={activeEffectiveServer}
              crossServerQualities={crossServerQualities}
              onLanguageChange={handleUnifiedLanguageSelect}
              onQualityChange={(qual) => {
                const cleanQ = qual.replace(/\s*\[(S1|S2|S3|S4|S5|S6|S7)\]/i, '').trim();
                saveProgressNow(playbackPosition, false, true);
                setActiveQuality(cleanQ);
                try {
                  localStorage.setItem('maxplay_preferred_quality', cleanQ);
                  localStorage.setItem('maxplay_video_quality', cleanQ);
                } catch {}
              }}
              onDiscoveredAudioTracks={(tracks) => {
                setDiscoveredAudioTracks(tracks);
                if (selectedServer === 'server7') {
                  setS7DiscoveredAudioTracks(tracks);
                } else if (selectedServer === 'server6') {
                  setS6DiscoveredAudioTracks(tracks);
                } else if (selectedServer === 'server5') {
                  setS5DiscoveredAudioTracks(tracks);
                } else if (selectedServer === 'server4') {
                  setS4DiscoveredAudioTracks(tracks);
                } else if (selectedServer === 'server3') {
                  setS3DiscoveredAudioTracks(tracks);
                } else if (selectedServer === 'server2') {
                  setS2DiscoveredAudioTracks(tracks);
                } else {
                  setS1DiscoveredAudioTracks(tracks);
                }
              }}
              onDiscoveredQualities={(quals) => {
                setDiscoveredQualities(quals);
                if (selectedServer === 'server7') {
                  setS7DiscoveredQualities(quals);
                } else if (selectedServer === 'server6') {
                  setS6DiscoveredQualities(quals);
                } else if (selectedServer === 'server5') {
                  setS5DiscoveredQualities(quals);
                } else if (selectedServer === 'server4') {
                  setS4DiscoveredQualities(quals);
                } else if (selectedServer === 'server3') {
                  setS3DiscoveredQualities(quals);
                } else if (selectedServer === 'server2') {
                  setS2DiscoveredQualities(quals);
                } else {
                  setS1DiscoveredQualities(quals);
                }
              }}
              onProgress={handleProgress}
              onDuration={handleDurationUpdate}
              onFirstFrameRendered={() => {
                // First frame delivered smoothly
              }}
              onPause={(time, totalDuration) => {
                saveProgressNow(time, false, true, totalDuration);
              }}
              onNext={hasNext ? handleNextEpisode : undefined}
              nextEpisodeTitle={
                isSeries && !isMovie && activeSeasonEpisodes.length > selectedEpisodeIndex + 1
                  ? (activeSeasonEpisodes[selectedEpisodeIndex + 1]?.title || `Episode ${selectedEpisodeIndex + 2}`)
                  : isMovie && selectedPartIndex + 1 < movieTotalParts
                  ? `Part ${selectedPartIndex + 2}`
                  : undefined
              }
              onComplete={isAutoNextEnabled && hasNext ? handleNextEpisode : undefined}
              onBack={handleBackWithMiniplayer}
            />
          );
        })()}
      </div>

      {/* 2. Scrollable Body Content Below Player */}
      <div 
        ref={scrollContainerRef}
        className={
          isNativePipActive
            ? "hidden"
            : "flex-1 w-full overflow-y-auto overflow-x-hidden bg-[#101116] text-white pb-36 font-sans scroll-smooth"
        }
      >
        <div className="px-3.5 sm:px-5 pt-3.5 pb-6 z-10 w-full max-w-5xl mx-auto">
        
        {/* TITLE & INFO ROW (Directly on dark background, matching reference screenshot) */}
        <div className="flex items-center gap-3 min-w-0 mb-1.5">
          <h1 
            className="text-[20px] sm:text-[22px] font-bold text-white tracking-tight leading-snug truncate max-w-[78%]"
            title={content.title}
          >
            {content.title}
          </h1>
          <button 
            type="button"
            onClick={() => {
              adManager.handleActionDockClick(!!user?.isPremium);
              setShowDetails(true);
            }}
            className="flex items-center gap-0.5 text-[14px] sm:text-[15px] font-normal text-[#8e929b] hover:text-white transition-colors cursor-pointer shrink-0 active:scale-95"
          >
            <span>Info</span>
            <ChevronDown className="w-4 h-4 -rotate-90 text-[#8e929b]" />
          </button>
        </div>

        {/* SINGLE-LINE METADATA ROW: [TV/Movie Icon] | ★ 9.5 | 480P | 2025 | Japan | Action • Anime */}
        <div className="flex items-center gap-2 text-[12px] sm:text-[13px] text-[#7c808b] whitespace-nowrap overflow-hidden select-none mb-3.5">
          {/* Strictly colored TV icon for Series/Anime or Movie Roll icon for Movie */}
          {isMovie ? (
            <Film className="w-3.5 h-3.5 text-[#6c7078] shrink-0" />
          ) : (
            <Tv className="w-3.5 h-3.5 text-[#6c7078] shrink-0" />
          )}

          <span className="text-[#3a3d46] shrink-0">|</span>

          {/* Star Rating */}
          <span className="flex items-center gap-1 text-[#f59e0b] font-medium shrink-0">
            <Star className="w-3.5 h-3.5 fill-[#f59e0b] text-[#f59e0b]" />
            <span>{ratingValue}</span>
          </span>

          <span className="text-[#3a3d46] shrink-0">|</span>

          {/* Selected Quality */}
          <span className="text-[#7c808b] shrink-0 uppercase">
            {activeQuality && activeQuality !== 'auto'
              ? activeQuality.replace(/\s*\[(S1|S2|S3|S4|S5)\]/i, '').toUpperCase()
              : (discoveredQualities[0] || 'AUTO').replace(/\s*\[(S1|S2|S3|S4|S5)\]/i, '').toUpperCase()}
          </span>

          <span className="text-[#3a3d46] shrink-0">|</span>

          {/* Release Year */}
          <span className="text-[#7c808b] shrink-0">{releaseYear}</span>

          <span className="text-[#3a3d46] shrink-0">|</span>

          {/* Country */}
          <span className="text-[#7c808b] shrink-0">{countryName}</span>

          <span className="text-[#3a3d46] shrink-0">|</span>

          {/* Genres (strictly constrained to fit single line) */}
          <span className="text-[#7c808b] truncate">
            {genreList.slice(0, 2).join(' • ')}
          </span>
        </div>

        {/* 4 HORIZONTAL PILL ACTION BUTTONS (+ My List, Share, Download, Server 1) */}
        <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar scrollbar-none py-0.5 mb-4">
          {/* 1. + My List (Fixed size, dark background in both states, no green color) */}
          <button 
            id="action-btn-my-list"
            type="button"
            onClick={() => {
              adManager.handleActionDockClick(!!user?.isPremium);
              handleMyListToggle();
            }}
            className="shrink-0 flex items-center justify-center gap-1.5 h-[38px] w-[108px] px-3 rounded-full bg-[#1e2029] hover:bg-[#262936] text-[#e4e6eb] text-[12.5px] font-medium transition-colors cursor-pointer active:scale-95 whitespace-nowrap"
          >
            {isMyList ? (
              <Check className="w-3.5 h-3.5 text-white stroke-[2.5] shrink-0" />
            ) : (
              <Plus className="w-4 h-4 text-[#b0b3b8] stroke-[2] shrink-0" />
            )}
            <span className="truncate">{isMyList ? 'In My List' : 'My List'}</span>
          </button>

          {/* 2. Share */}
          <button 
            type="button"
            onClick={() => {
              adManager.handleActionDockClick(!!user?.isPremium);
              handleShare();
            }}
            className="shrink-0 flex items-center justify-center gap-2 h-[38px] px-4 rounded-full bg-[#1e2029] hover:bg-[#262936] text-[#e4e6eb] text-[13px] font-medium transition-colors cursor-pointer active:scale-95"
          >
            <svg className="w-4 h-4 text-[#b0b3b8] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6" />
              <path d="m21 3-9 9" />
              <path d="M15 3h6v6" />
            </svg>
            <span>Share</span>
          </button>

          {/* 3. Download (Right next to Share for high visibility) */}
          {(() => {
            const isContentHlsSupported = Boolean(
              content.isSmartHls ||
              content.isToonix ||
              (content as any)?.isQuaternary ||
              content.isGhostFlix ||
              (content as any)?.isQuinary ||
              (content as any)?.isSevenReels ||
              (content as any)?.isSenary ||
              (content as any)?.isToonPlay ||
              (content as any)?.isSeptenary ||
              (currentEpisode as any)?.isSmartHls ||
              (currentEpisode as any)?.isToonix ||
              (currentEpisode as any)?.isGhostFlix ||
              (currentEpisode as any)?.isSevenReels ||
              (currentEpisode as any)?.isToonPlay ||
              (activeMoviePart as any)?.isSmartHls ||
              (activeMoviePart as any)?.isToonix ||
              (activeMoviePart as any)?.isGhostFlix ||
              (activeMoviePart as any)?.isSevenReels ||
              (activeMoviePart as any)?.isToonPlay ||
              secondaryServerUrl ||
              tertiaryServerUrl ||
              quaternaryServerUrl ||
              quinaryServerUrl ||
              senaryServerUrl ||
              septenaryServerUrl ||
              (content.videoUrl && (content.videoUrl.includes('.m3u8') || content.videoUrl.includes('m3u8') || content.videoUrl.includes('.mp4'))) ||
              (currentEpisode?.videoUrl && (currentEpisode.videoUrl.includes('.m3u8') || currentEpisode.videoUrl.includes('m3u8') || currentEpisode.videoUrl.includes('.mp4'))) ||
              SmartStreamService.isExtractableSource(content.videoUrl, content.isSmartHls) ||
              SmartStreamService.isExtractableSource(currentEpisode?.videoUrl, (currentEpisode as any)?.isSmartHls) ||
              SmartStreamService.isExtractableSource(secondaryServerUrl, true) ||
              SmartStreamService.isExtractableSource(tertiaryServerUrl, true) ||
              SmartStreamService.isExtractableSource(quaternaryServerUrl, true) ||
              SmartStreamService.isExtractableSource(quinaryServerUrl, true) ||
              SmartStreamService.isExtractableSource(senaryServerUrl, true) ||
              SmartStreamService.isExtractableSource(septenaryServerUrl, true)
            );

            return (
              <button 
                type="button"
                onClick={() => {
                  if (!isContentHlsSupported) {
                    setToastMessage("Offline download is only available for verified streaming sources.");
                    setTimeout(() => setToastMessage(null), 3500);
                    return;
                  }
                  setShowDownloadModal(true);
                }}
                className={`shrink-0 flex items-center justify-center gap-2 h-[38px] px-4 rounded-full bg-[#1e2029] hover:bg-[#262936] text-[13px] font-medium transition-colors cursor-pointer active:scale-95 ${
                  isContentHlsSupported ? 'text-[#e4e6eb]' : 'text-white/50'
                }`}
                title={isContentHlsSupported ? "Download for offline viewing" : "Download not available for this stream"}
              >
                <Download className="w-4 h-4 text-[#b0b3b8] stroke-[2] shrink-0" />
                <span>Download</span>
              </button>
            );
          })()}

          {/* 4. Server Pill Action Button (Replaces Comments button in action dock per spec) */}
          <button 
            ref={serverTriggerRef}
            data-selector-trigger="server"
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              adManager.handleActionDockClick(!!user?.isPremium);
              setIsLanguageModalOpen(false);
              setIsQualityModalOpen(false);
              setIsSeasonModalOpen(false);
              setIsServerModalOpen(prev => !prev);
            }}
            className="shrink-0 flex items-center justify-center gap-2 h-[38px] px-4 rounded-full bg-[#1e2029] hover:bg-[#262936] text-[#e4e6eb] text-[13px] font-medium transition-colors cursor-pointer active:scale-95"
            title="Switch Streaming Server"
          >
            {activeEffectiveServer === 'server2' ? (
              <Globe className="w-4 h-4 text-amber-400 stroke-[2] shrink-0" />
            ) : activeEffectiveServer === 'server3' ? (
              <Shield className="w-4 h-4 text-red-400 stroke-[2] shrink-0" />
            ) : activeEffectiveServer === 'server4' ? (
              <Radio className="w-4 h-4 text-sky-400 stroke-[2] shrink-0" />
            ) : activeEffectiveServer === 'server5' ? (
              <Sparkles className="w-4 h-4 text-rose-400 stroke-[2] shrink-0" />
            ) : activeEffectiveServer === 'server6' ? (
              <Zap className="w-4 h-4 text-emerald-400 stroke-[2] shrink-0" />
            ) : activeEffectiveServer === 'server7' ? (
              <Radio className="w-4 h-4 text-indigo-400 stroke-[2] shrink-0" />
            ) : (
              <Zap className="w-4 h-4 text-[#A78BFA] fill-[#A78BFA]/30 stroke-[2] shrink-0" />
            )}
            <span>
              {activeEffectiveServer === 'server2'
                ? '🌍 Server 2'
                : activeEffectiveServer === 'server3'
                ? '🛡️ Server 3'
                : activeEffectiveServer === 'server4'
                ? '🧪 Server 4'
                : activeEffectiveServer === 'server5'
                ? '👻 Server 5'
                : activeEffectiveServer === 'server6'
                ? '⚡ Server 6'
                : activeEffectiveServer === 'server7'
                ? '🌀 Server 7'
                : '⚡ Server 1'}
            </span>
          </button>
        </div>

        {/* Floating Toast Feedback Bar */}
        {toastMessage && (
          <div className="flex justify-center -mt-1 mb-2.5 animate-in fade-in duration-150">
            <span className="px-3.5 py-1 rounded-full bg-[#8B5CF6] text-white text-[11px] font-bold shadow-lg border border-purple-400/40">
              {toastMessage}
            </span>
          </div>
        )}

        {/* PLAYBACK & RESOURCES SECTION */}
        <div className="relative z-30 pt-1">
            {/* Header Row: Playback & Resources + Uploaded by MaxPlay Admin ? */}
            <div className="relative flex items-center gap-2.5 mb-3 min-w-0">
              <span className="font-bold text-[16px] sm:text-[17px] text-white tracking-tight shrink-0">
                Playback & Resources
              </span>
              <div className="text-[12px] sm:text-[13px] text-[#7c808b] flex items-center gap-1.5 min-w-0 truncate">
                <span className="truncate">
                  Uploaded by {content.uploader?.name || 'MaxPlay Admin'}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (helpConfirmPending) {
                      if (helpConfirmTimerRef.current) {
                        clearTimeout(helpConfirmTimerRef.current);
                        helpConfirmTimerRef.current = null;
                      }
                      setHelpConfirmPending(false);
                      window.dispatchEvent(new CustomEvent('MAXPLAY_OPEN_FEEDBACK_SCREEN'));
                    } else {
                      setHelpConfirmPending(true);
                      if (helpConfirmTimerRef.current) clearTimeout(helpConfirmTimerRef.current);
                      helpConfirmTimerRef.current = setTimeout(() => {
                        setHelpConfirmPending(false);
                      }, 3200);
                    }
                  }}
                  className={`p-0.5 rounded-full transition cursor-pointer shrink-0 ${
                    helpConfirmPending
                      ? 'text-[#A78BFA] bg-[#8B5CF6]/20 ring-1 ring-[#8B5CF6]/50 scale-110'
                      : 'text-[#7c808b] hover:text-white'
                  }`}
                  title="Need help? Tap twice to open Feedback & Support"
                >
                  <HelpCircle className="w-4 h-4 shrink-0" />
                </button>
              </div>

              {/* 2-Step Interactive Help Tooltip Popup */}
              <AnimatePresence>
                {helpConfirmPending && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.16 } }}
                    exit={{ opacity: 0, y: 4, scale: 0.95, transition: { duration: 0.12 } }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (helpConfirmTimerRef.current) clearTimeout(helpConfirmTimerRef.current);
                      setHelpConfirmPending(false);
                      window.dispatchEvent(new CustomEvent('MAXPLAY_OPEN_FEEDBACK_SCREEN'));
                    }}
                    className="absolute right-0 -top-11 z-50 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#181924] border border-[#8B5CF6]/50 shadow-[0_8px_24px_rgba(0,0,0,0.85)] text-[11px] font-semibold text-white cursor-pointer"
                  >
                    <span className="w-2 h-2 rounded-full bg-[#8B5CF6] animate-ping shrink-0" />
                    <span>Need help or issue? Tap <strong className="text-[#A78BFA]">?</strong> again for Feedback & Support</span>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* External Selector Boxes Row: Language -> Season (Series only) -> Quality */}
            <div className="relative z-40 flex flex-col gap-3 mb-3.5">
                <div className="relative flex items-center gap-2.5 overflow-x-auto no-scrollbar scrollbar-none py-0.5 w-full">
                    {/* 1. Language Selector Box */}
                    <button
                      ref={languageTriggerRef}
                      data-selector-trigger="language"
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsSeasonModalOpen(false);
                        setIsQualityModalOpen(false);
                        setIsLanguageModalOpen(prev => {
                          const next = !prev;
                          if (next) {
                            adManager.handleSelectorClick(!!user?.isPremium);
                          }
                          return next;
                        });
                      }}
                      className="shrink-0 inline-flex items-center justify-between gap-2.5 bg-[#14161d] hover:bg-[#1c1f28] active:scale-95 border border-white/15 rounded-[6px] h-[38px] px-3.5 text-[13px] font-normal text-[#e4e6eb] transition-colors cursor-pointer"
                      title="Change Audio Language"
                    >
                      <span className="truncate max-w-[115px]">
                        {effectiveActiveLanguage ? effectiveActiveLanguage.replace(/\[.*?\]|\(.*?\)/g, '').trim() : 'Language'}
                      </span>
                      <ChevronDown className={`w-4 h-4 text-[#8e929b] transition-transform duration-150 shrink-0 ${isLanguageModalOpen ? 'rotate-180 text-white' : ''}`} />
                    </button>

                    {/* 2. Season Selector Box (Series/Anime only) */}
                    {!isMovie && (
                      <button
                        ref={seasonTriggerRef}
                        data-selector-trigger="season"
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setIsLanguageModalOpen(false);
                          setIsQualityModalOpen(false);
                          setIsSeasonModalOpen(prev => {
                            const next = !prev;
                            if (next) {
                              adManager.handleSelectorClick(!!user?.isPremium);
                            }
                            return next;
                          });
                        }}
                        className="shrink-0 inline-flex items-center justify-between gap-2.5 bg-[#14161d] hover:bg-[#1c1f28] active:scale-95 border border-white/15 rounded-[6px] h-[38px] px-3.5 text-[13px] font-normal text-[#e4e6eb] transition-colors cursor-pointer"
                        title="Change Season"
                      >
                        <span className="truncate max-w-[125px]">
                          {content.seasonsData?.[selectedSeasonIndex]?.seasonTitle ||
                            content.seasonsData?.[selectedSeasonIndex]?.title ||
                            `Season ${selectedSeasonIndex + 1}`}
                        </span>
                        <ChevronDown className={`w-4 h-4 text-[#8e929b] transition-transform duration-150 shrink-0 ${isSeasonModalOpen ? 'rotate-180 text-white' : ''}`} />
                      </button>
                    )}

                    {/* 3. Quality Selector Box */}
                    <button
                      ref={qualityTriggerRef}
                      data-selector-trigger="quality"
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsLanguageModalOpen(false);
                        setIsSeasonModalOpen(false);
                        setIsServerModalOpen(false);
                        setIsQualityModalOpen(prev => {
                          const next = !prev;
                          if (next) {
                            adManager.handleSelectorClick(!!user?.isPremium);
                          }
                          return next;
                        });
                      }}
                      className="shrink-0 inline-flex items-center justify-between gap-2.5 bg-[#14161d] hover:bg-[#1c1f28] active:scale-95 border border-white/15 rounded-[6px] h-[38px] px-3.5 text-[13px] font-normal text-[#e4e6eb] uppercase transition-colors cursor-pointer"
                      title="Change Video Quality"
                    >
                      <span className="truncate max-w-[90px]">
                        {activeQuality === 'auto'
                          ? (discoveredQualities[0] ? discoveredQualities[0].toUpperCase() : 'AUTO')
                          : activeQuality.replace(/\s*\[(S1|S2|S3|S4)\]/i, '').toUpperCase()}
                      </span>
                      <ChevronDown className={`w-4 h-4 text-[#8e929b] transition-transform duration-150 shrink-0 ${isQualityModalOpen ? 'rotate-180 text-white' : ''}`} />
                    </button>


                </div>

                {/* Slide-up Selector Panels anchored directly below the video player */}
                <SoloLevelingSelectorModal
                  isOpen={isLanguageModalOpen}
                  onClose={() => setIsLanguageModalOpen(false)}
                  triggerRef={languageTriggerRef}
                  type="language"
                  selectedServer={selectedServer}
                  contentTitle={content.title}
                  languages={currentServerLanguages}
                  activeLanguage={effectiveActiveLanguage}
                  onSelectLanguage={handleUnifiedLanguageSelect}
                />

                <SoloLevelingSelectorModal
                  isOpen={isQualityModalOpen}
                  onClose={() => setIsQualityModalOpen(false)}
                  triggerRef={qualityTriggerRef}
                  type="quality"
                  selectedServer={selectedServer}
                  contentTitle={content.title}
                  qualities={availableDetailQualities}
                  activeQuality={activeQuality}
                  onSelectQuality={(newQual) => {
                    const cleanQ = newQual.replace(/\s*\[(S1|S2|S3)\]/i, '').trim();
                    saveProgressNow(playbackPosition, false, true);
                    setActiveQuality(cleanQ);
                    try {
                      localStorage.setItem('maxplay_preferred_quality', cleanQ);
                      localStorage.setItem('maxplay_video_quality', cleanQ);
                    } catch {}
                  }}
                />

                <SoloLevelingSelectorModal
                  isOpen={isServerModalOpen}
                  onClose={() => setIsServerModalOpen(false)}
                  triggerRef={serverTriggerRef}
                  type="server"
                  isAnime={isAnimeContent}
                  selectedServer={activeEffectiveServer}
                  availableServers={availableServers}
                  onSelectServer={handleSelectServer}
                  contentTitle={content.title}
                />



                {!isMovie && (
                  <SoloLevelingSelectorModal
                    isOpen={isSeasonModalOpen}
                    onClose={() => setIsSeasonModalOpen(false)}
                    triggerRef={seasonTriggerRef}
                    type="season"
                    contentTitle={content.title}
                    seasons={seasonOptions}
                    selectedSeasonIndex={selectedSeasonIndex}
                    onSelectSeason={(sIdx) => {
                      userExplicitlyChoseEpisodeRef.current = true;
                      saveProgressNow(playbackPosition, false, true);
                      setSelectedSeasonIndex(sIdx);
                      
                      let targetEpIdx = 0;
                      const targetSeasonEpisodes = content.seasonsData?.[sIdx]?.episodes || [];
                      const maxValidEp = Math.max(0, targetSeasonEpisodes.length - 1);
                      
                      if (seasonEpisodeMap[sIdx] !== undefined) {
                        targetEpIdx = Math.min(seasonEpisodeMap[sIdx], maxValidEp);
                      } else {
                        let latestEpWatched = 0;
                        let latestEpTime = 0;
                        for (let epI = 0; epI < targetSeasonEpisodes.length; epI++) {
                          for (let pI = 0; pI < 10; pI++) {
                            const pData = partProgressMap[`s${sIdx}_e${epI}_p${pI}`];
                            if (pData && (pData.time > 0 || (pData.updatedAt || 0) > latestEpTime)) {
                              latestEpWatched = epI;
                              latestEpTime = pData.updatedAt || pData.time;
                            }
                          }
                        }
                        targetEpIdx = latestEpWatched;
                      }
                      
                      setSelectedEpisodeIndex(targetEpIdx);
                      setSeasonEpisodeMap(prev => ({ ...prev, [sIdx]: targetEpIdx }));

                      let targetPart = 0;
                      let targetKey = `s${sIdx}_e${targetEpIdx}_p0`;
                      let targetSaved = partProgressMap[targetKey];
                      for (let p = 1; p < 10; p++) {
                        const pKey = `s${sIdx}_e${targetEpIdx}_p${p}`;
                        const pSaved = partProgressMap[pKey];
                        if (pSaved && (pSaved.time > 0 || (pSaved.updatedAt || 0) > (targetSaved?.updatedAt || 0))) {
                          targetPart = p;
                          targetKey = pKey;
                          targetSaved = pSaved;
                        }
                      }

                      setSelectedPartIndex(targetPart);
                      setPlaybackPosition(targetSaved?.time || 0);
                      if (targetSaved?.language) setActiveLanguage(targetSaved.language);
                      if (targetSaved?.quality) setActiveQuality(targetSaved.quality);
                      setUserInitiatedPlayTrigger(Date.now());
                    }}
                  />
                )}
            </div>

            {/* ========================================================================= */}
            {/* MOVIE MODE: Full-Width Purple Gradient Title Bar (matching moviemodedetailsscreen) */}
            {/* ========================================================================= */}
            {isMovie ? (
              <div className="pt-0.5 pb-1">
                <button
                  type="button"
                  onClick={() => {
                    scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="w-full h-[50px] px-5 rounded-[10px] bg-gradient-to-r from-[#7c3aed] via-[#8b5cf6] to-[#6d28d9] shadow-[0_0_20px_rgba(124,58,237,0.35)] flex items-center justify-center cursor-pointer active:scale-[0.99] transition-transform"
                  title={content.title}
                >
                  <span className="text-white text-[16px] sm:text-[17px] font-bold tracking-tight truncate max-w-full">
                    {content.title}
                  </span>
                </button>
              </div>
            ) : (
              /* ========================================================================= */
              /* SERIES / ANIME MODE: Pinned "All" Box + Horizontally Scrollable Episode Boxes */
              /* ========================================================================= */
              <div className="flex items-center gap-2.5 w-full py-0.5">
                {/* Fixed "All" Button on the far left — never scrolls away when episodes are scrolled */}
                <button
                  type="button"
                  onClick={() => setIsAllEpisodesModalOpen(true)}
                  className="shrink-0 w-[52px] h-[48px] flex items-center justify-center rounded-[6px] bg-[#1e2029] hover:bg-[#262936] text-[#e4e6eb] text-[13px] font-medium transition-colors cursor-pointer active:scale-95"
                  title="All Episodes Grid"
                >
                  All
                </button>

                {/* Horizontally Scrollable Episode Boxes (01, 02, 03...) */}
                <div
                  className="flex-1 flex items-center gap-2.5 overflow-x-auto py-1 pr-1 no-scrollbar scrollbar-none"
                  style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
                >
                  {(activeSeasonEpisodes.length > 0 ? activeSeasonEpisodes : [{ id: '1', title: 'Episode 1' }]).map((ep, idx) => {
                    const isCurrent = selectedEpisodeIndex === idx;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          adManager.handleEpisodeClick(!!user?.isPremium);
                          handleSelectEpisode(idx);
                        }}
                        className={`shrink-0 w-[52px] h-[48px] flex items-center justify-center rounded-[6px] text-[14px] transition-colors cursor-pointer active:scale-95 ${
                          isCurrent
                            ? 'bg-gradient-to-b from-[#8b5cf6] to-[#6d28d9] border border-[#c4b5fd] shadow-[0_0_12px_rgba(139,92,246,0.45)] text-white font-semibold'
                            : 'bg-[#1e2029] hover:bg-[#262936] text-[#e4e6eb] font-medium'
                        }`}
                      >
                        {(idx + 1).toString().padStart(2, '0')}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
        </div>

        {/* NATIVE BANNER AD — Placed between Episode/Playback section and For you / Comments tabs */}
        <div className="my-1.5">
          <NativeBanner screen="detail" />
        </div>

        {/* Navigation Tabs: Clean Underline Tabs ("For you" & "Comments") matching reference image */}
        <div ref={commentsSectionRef} className="mb-3">
          <div className="flex items-center gap-6 border-b border-white/10">
              <button 
                  type="button"
                  onClick={() => { adManager.handleSectionToggleClick(!!user?.isPremium); setActiveTab('forYou'); }}
                  className={`relative pb-2.5 text-[15px] sm:text-[16px] transition-colors cursor-pointer ${
                    activeTab === 'forYou' 
                      ? 'text-white font-bold' 
                      : 'text-[#7c808b] font-normal hover:text-white/80'
                  }`}
              >
                  <span>For you</span>
                  {activeTab === 'forYou' && (
                    <span className="absolute bottom-0 inset-x-0 h-[3px] bg-white rounded-full" />
                  )}
              </button>
              
              <button 
                  type="button"
                  onClick={() => { adManager.handleSectionToggleClick(!!user?.isPremium); setActiveTab('comments'); }}
                  className={`relative pb-2.5 text-[15px] sm:text-[16px] transition-colors cursor-pointer ${
                    activeTab === 'comments' 
                      ? 'text-white font-bold' 
                      : 'text-[#7c808b] font-normal hover:text-white/80'
                  }`}
              >
                  <span>Comments({comments.length > 99 ? '99+' : comments.length})</span>
                  {activeTab === 'comments' && (
                    <span className="absolute bottom-0 inset-x-0 h-[3px] bg-white rounded-full" />
                  )}
              </button>
          </div>
        </div>

        {/* TAB 1: FOR YOU - 9-CARD DESIGN (Clean Poster + Top-Right Language Tag + Dark Footer Strip) */}
        {activeTab === 'forYou' && (
            <div>
                <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5 pt-1">
                    {recommendationGrid.map((item, idx) => {
                        const displayPoster =
                          (item as any).customImage ||
                          item.posterUrl ||
                          item.backdropUrl ||
                          'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=300';
                        const displayTitle = (item as any).customTitle || item.title;
                        const langBadge =
                          item.language ||
                          (Array.isArray((item as any).audioLanguages) && (item as any).audioLanguages[0]) ||
                          '';

                        return (
                          <div 
                              key={`${item.id}-${idx}`}
                              onClick={() => {
                                if (onSelectContent) {
                                  onSelectContent(item);
                                }
                                scrollContainerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className="group relative flex flex-col cursor-pointer transition-transform duration-150 active:scale-95 select-none rounded-lg overflow-hidden bg-[#181a22] border border-white/5"
                          >
                             {/* Clean Vertical Poster Box */}
                             <div className="relative w-full aspect-[2/3] overflow-hidden bg-[#1C1C1E]">
                               <img 
                                  src={displayPoster} 
                                  alt={displayTitle} 
                                  className="h-full w-full object-cover" 
                                  loading="lazy"
                                  decoding="async"
                               />

                               {/* Top Right Language Badge */}
                               {langBadge && (
                                 <div className="absolute top-1.5 right-1.5 rounded bg-black/75 px-2 py-0.5 text-[10px] font-medium text-white pointer-events-none">
                                   {langBadge}
                                 </div>
                               )}
                             </div>

                             {/* Attached Dark Footer Strip with Single-Line Truncated Title */}
                             <div className="bg-[#181a22] px-2 py-2 text-left">
                               <h3 className="truncate text-[12px] sm:text-[13px] font-normal text-[#c8cbd2] group-hover:text-white transition-colors leading-tight" title={displayTitle}>
                                 {displayTitle}
                               </h3>
                             </div>
                          </div>
                        );
                    })}
                </div>
            </div>
        )}

        {/* TAB 2: COMMENTS - FULLY FUNCTIONAL */}
        {activeTab === 'comments' && (
          <div className="flex flex-col gap-4 animate-in fade-in duration-200">
            {/* Post Comment Input Box with User Avatar */}
            <div className="bg-[#121215] border border-white/5 rounded-2xl p-3.5">
              <div className="flex gap-3">
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-gradient-to-tr from-[#8B5CF6] to-[#06b6d4] flex items-center justify-center shrink-0 font-bold text-xs sm:text-sm text-white shadow-md overflow-hidden ring-1 ring-white/10">
                  {user?.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || 'User'}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : user ? (
                    (user.displayName || user.email || 'U').charAt(0).toUpperCase()
                  ) : (
                    '?'
                  )}
                </div>
                <div className="flex-1 relative">
                  <textarea
                    value={newComment}
                    onChange={(e) => setNewComment(e.target.value)}
                    placeholder={user ? "Write a comment..." : "Sign in to join the conversation..."}
                    disabled={!user || isSubmittingComment}
                    rows={2}
                    className="w-full bg-[#1a1a1f] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-white placeholder-white/40 focus:outline-none focus:border-[#8B5CF6] resize-none transition disabled:opacity-50"
                  />
                  <div className="flex items-center justify-between mt-2">
                    <span className="text-[10px] text-white/40">
                      {user ? `Logged in as @${user.displayName || user.email?.split('@')[0]}` : 'Read only mode'}
                    </span>
                    <button
                      onClick={submitComment}
                      disabled={!user || !newComment.trim() || isSubmittingComment}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 bg-[#8B5CF6] hover:bg-[#7c3aed] text-white rounded-lg text-xs font-bold transition disabled:opacity-40 disabled:bg-white/10 cursor-pointer shadow-md shadow-purple-900/30"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{isSubmittingComment ? 'Posting...' : 'Post'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Comments List */}
            {comments.length === 0 ? (
              <div className="text-center py-12 text-white/40 bg-[#121215]/50 border border-white/5 rounded-2xl">
                <MessageSquare className="w-10 h-10 mx-auto mb-2 opacity-30 text-purple-400" />
                <p className="text-sm font-semibold text-white/70">No comments yet</p>
                <p className="text-xs text-white/40">Be the first to share your thoughts on this!</p>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {comments.map((comment) => (
                  <CommentCard
                    key={comment.id}
                    comment={comment}
                    currentUserId={user?.uid}
                    currentUserPhoto={user?.photoURL || undefined}
                    currentUserName={user?.displayName || user?.email?.split('@')[0] || undefined}
                    onLike={() => handleLikeComment(comment.id)}
                    onLikeReply={handleLikeReply}
                    onReply={handleReplyComment}
                    onDeleteComment={handleDeleteComment}
                    onDeleteReply={handleDeleteReply}
                    onReport={handleReportComment}
                  />
                ))}
              </div>
            )}
          </div>
        )}

      </div>

      {/* ALL EPISODES GRID MODAL (Grid View Only — Thumbnail View Discontinued, Static Purple Gradient) */}
      {isAllEpisodesModalOpen && !isMovie && content && (
        <div
          className="fixed inset-x-0 bottom-0 top-[min(56.25vw,42vh)] z-50 bg-black/65 flex items-end justify-center p-0"
          style={{ willChange: 'opacity', transform: 'translateZ(0)' }}
          onClick={() => setIsAllEpisodesModalOpen(false)}
        >
          <div
            className="bg-[#101116] border-t border-white/10 w-full h-full rounded-t-2xl flex flex-col overflow-hidden shadow-2xl animate-in slide-in-from-bottom-4 duration-150"
            style={{ willChange: 'transform', transform: 'translate3d(0,0,0)' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-4 py-3.5 border-b border-white/10 bg-[#14151c] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-[15px] sm:text-base font-bold text-white truncate">
                  All Episodes ({activeSeasonEpisodes.length || 1})
                </span>
                <button
                  type="button"
                  onClick={() => setIsAutoNextEnabled(!isAutoNextEnabled)}
                  className="flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-white/80 cursor-pointer transition shrink-0"
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${isAutoNextEnabled ? 'bg-emerald-400' : 'bg-white/30'}`} />
                  <span>Auto Next</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setIsAllEpisodesModalOpen(false)}
                className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center hover:bg-white/10 text-white/70 hover:text-white transition cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Pure Grid of Episode Boxes (Static Purple Gradient on Selected, Zero Animation) */}
            <div className="p-4 overflow-y-auto flex-1 overscroll-contain">
              <div className="grid grid-cols-5 sm:grid-cols-8 gap-2.5">
                {(activeSeasonEpisodes.length > 0 ? activeSeasonEpisodes : [{ id: '1', title: 'Episode 1' }]).map((ep, idx) => {
                  const isCurrent = selectedEpisodeIndex === idx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        adManager.handleEpisodeClick(!!user?.isPremium);
                        handleSelectEpisode(idx);
                        setIsAllEpisodesModalOpen(false);
                      }}
                      className={`h-[48px] flex items-center justify-center rounded-[6px] text-[14px] transition-colors cursor-pointer active:scale-95 ${
                        isCurrent
                          ? 'bg-gradient-to-b from-[#8b5cf6] to-[#6d28d9] border border-[#c4b5fd] shadow-[0_0_12px_rgba(139,92,246,0.45)] text-white font-semibold'
                          : 'bg-[#1e2029] hover:bg-[#262936] text-[#e4e6eb] font-medium'
                      }`}
                    >
                      {(idx + 1).toString().padStart(2, '0')}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Details Info Slide-Up Sheet Anchored Directly Below Video Player (GPU-Optimized) */}
      {showDetails && content && (
        <div 
          className="fixed inset-x-0 bottom-0 top-[min(56.25vw,42vh)] z-50 bg-black/65 flex items-end justify-center p-0"
          style={{ willChange: 'opacity', transform: 'translateZ(0)' }}
          onClick={() => setShowDetails(false)}
        >
          <div 
            className="bg-[#121318] border-t border-white/15 w-full h-full rounded-t-2xl p-5 overflow-y-auto overscroll-contain shadow-2xl animate-in slide-in-from-bottom-4 duration-150"
            style={{ willChange: 'transform', transform: 'translate3d(0,0,0)' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3.5 mb-3.5 border-b border-white/10 sticky top-0 bg-[#121318] z-10">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Info className="w-4.5 h-4.5 text-purple-400" />
                <span>Content Details</span>
              </h2>
              <button 
                type="button"
                onClick={() => setShowDetails(false)}
                className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center hover:bg-white/10 text-white/70 hover:text-white transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5 text-xs sm:text-sm">
              <div>
                <span className="text-[10px] text-white/40 uppercase tracking-wider block mb-0.5 font-bold">Title</span>
                <p className="font-semibold text-white">{content.title}</p>
              </div>

              <div>
                <span className="text-[10px] text-white/40 uppercase tracking-wider block mb-0.5 font-bold">Synopsis</span>
                <p className="text-white/80 leading-relaxed text-xs">
                  {content.description || 'No description provided.'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="bg-white/5 p-2.5 rounded-xl border border-white/5">
                  <span className="text-[10px] text-white/40 uppercase tracking-wider block mb-0.5 font-bold">Format</span>
                  <p className="font-semibold text-white capitalize">{content.type}</p>
                </div>
                <div className="bg-white/5 p-2.5 rounded-xl border border-white/5">
                  <span className="text-[10px] text-white/40 uppercase tracking-wider block mb-0.5 font-bold">Rating</span>
                  <p className="font-semibold text-amber-400">★ {content.rating || 'N/A'}</p>
                </div>
                <div className="bg-white/5 p-2.5 rounded-xl border border-white/5">
                  <span className="text-[10px] text-white/40 uppercase tracking-wider block mb-0.5 font-bold">Release Year</span>
                  <p className="font-semibold text-white">{content.year || '2024'}</p>
                </div>
                <div className="bg-white/5 p-2.5 rounded-xl border border-white/5">
                  <span className="text-[10px] text-white/40 uppercase tracking-wider block mb-0.5 font-bold">Country</span>
                  <p className="font-semibold text-white">{content.country || 'Japan'}</p>
                </div>
              </div>

              {content.genres && content.genres.length > 0 && (
                <div>
                  <span className="text-[10px] text-white/40 uppercase tracking-wider block mb-1 font-bold">Genres</span>
                  <div className="flex flex-wrap gap-1.5">
                    {content.genres.map((g, idx) => (
                      <span key={idx} className="px-2.5 py-1 rounded-lg bg-purple-500/10 border border-purple-500/20 text-purple-300 text-[11px] font-medium">
                        {g}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {content.uploader && (
                <div className="pt-2 border-t border-white/10">
                  <span className="text-[10px] text-white/40 uppercase tracking-wider block mb-0.5 font-bold">Uploaded By</span>
                  <p className="font-semibold text-white flex items-center gap-1.5">
                    <span>{content.uploader.name || 'MaxPlay Admin'}</span>
                    {content.uploader.verified && (
                      <Check className="w-3.5 h-3.5 text-blue-400" />
                    )}
                  </p>
                </div>
              )}

              {/* NATIVE BANNER AD */}
              <NativeBanner screen="detail" />
            </div>
          </div>
        </div>
      )}

      {/* Modern Report Modal with Selectable Categories */}
      {reportModalOpen && reportingTarget && (
        <div 
          className="fixed inset-x-0 bottom-0 top-[min(56.25vw,42vh)] z-50 bg-black/75 flex items-end justify-center p-0"
          style={{ willChange: 'opacity', transform: 'translateZ(0)' }}
          onClick={() => {
            setReportModalOpen(false);
            setReportingTarget(null);
          }}
        >
          <div 
            className="bg-[#18181F] border-t border-white/15 w-full h-full rounded-t-2xl p-4 sm:p-5 overflow-y-auto overscroll-contain animate-in slide-in-from-bottom-4 duration-150 shadow-2xl flex flex-col"
            style={{ willChange: 'transform', transform: 'translate3d(0,0,0)' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-white/10 sticky top-0 bg-[#18181F] z-10">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
                  <Flag className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white leading-tight">Report to Moderation</h3>
                  <p className="text-[10px] text-white/50">Help maintain a safe community for all viewers</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReportModalOpen(false);
                  setReportingTarget(null);
                }}
                className="w-7 h-7 rounded-full bg-white/5 flex items-center justify-center hover:bg-white/10 text-white/70 hover:text-white transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Quoted Comment Preview */}
            <div className="mb-3 p-2.5 rounded-xl bg-black/40 border border-white/10 text-xs shrink-0">
              <div className="flex items-center gap-1.5 mb-1 text-[10px] text-white/50">
                <span className="font-semibold text-purple-300">
                  @{reportingTarget.reply ? reportingTarget.reply.username : reportingTarget.comment.username}
                </span>
                <span>•</span>
                <span className="capitalize">{reportingTarget.reply ? 'Reply' : 'Comment'}</span>
              </div>
              <p className="line-clamp-2 italic text-white/85 text-[11px] leading-relaxed">
                "{reportingTarget.reply ? reportingTarget.reply.text : reportingTarget.comment.text}"
              </p>
            </div>

            {/* Select Reason Category */}
            <div className="mb-3">
              <label className="text-[11px] font-bold text-white/80 block uppercase tracking-wider mb-1.5">
                Select Report Category
              </label>
              <div className="grid grid-cols-1 gap-1.5">
                {REPORT_CATEGORIES.map((cat) => {
                  const isSelected = reportCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setReportCategory(cat.id)}
                      className={`flex items-center justify-between text-left p-2.5 rounded-xl border transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-purple-600/20 border-purple-500 text-white ring-1 ring-purple-500/50 shadow-md shadow-purple-950/30'
                          : 'bg-white/5 border-white/10 text-white/70 hover:bg-white/10 hover:text-white hover:border-white/20'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="text-xs font-bold text-white leading-snug">{cat.label}</div>
                        <div className="text-[10px] text-white/50 leading-tight">{cat.desc}</div>
                      </div>
                      {isSelected && <Check className="w-3.5 h-3.5 text-purple-400 stroke-[3] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Optional Context Input */}
            <div className="mb-4">
              <label className="text-[11px] font-bold text-white/80 block uppercase tracking-wider mb-1">
                Additional Details <span className="text-white/40 font-normal text-[10px]">(Optional)</span>
              </label>
              <textarea
                value={reportReasonDetails}
                onChange={(e) => setReportReasonDetails(e.target.value)}
                placeholder="Give our moderation team any extra context..."
                rows={2}
                className="w-full bg-[#121215] border border-white/10 rounded-xl p-2.5 text-xs text-white placeholder-white/40 focus:outline-none focus:border-purple-500 resize-none transition"
              />
            </div>

            {/* Actions */}
            <div className="flex items-center justify-end gap-2 pt-2.5 border-t border-white/10 sticky bottom-0 bg-[#18181F] z-10 mt-auto">
              <button
                type="button"
                onClick={() => {
                  setReportModalOpen(false);
                  setReportingTarget(null);
                }}
                disabled={isSubmittingReport}
                className="px-3.5 py-2 rounded-xl text-xs font-bold text-white/60 hover:text-white hover:bg-white/10 transition cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSubmitReport}
                disabled={isSubmittingReport}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-rose-500 to-purple-600 hover:from-rose-600 hover:to-purple-700 text-white text-xs font-bold shadow-lg shadow-rose-950/40 transition active:scale-95 disabled:opacity-50 cursor-pointer"
              >
                {isSubmittingReport ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Submitting...</span>
                  </>
                ) : (
                  <>
                    <Flag className="w-3.5 h-3.5" />
                    <span>Submit Report</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Instant Download Selection Modal */}
      <DownloadSelectionModal
        visible={showDownloadModal}
        content={content}
        initialSeasonIndex={selectedSeasonIndex}
        initialEpisodeIndex={selectedEpisodeIndex}
        selectedServer={selectedServer}
        activePrimaryUrl={primaryServerUrl}
        activeSecondaryUrl={secondaryServerUrl}
        activeTertiaryUrl={tertiaryServerUrl}
        activeQuaternaryUrl={quaternaryServerUrl}
        activeQuinaryUrl={quinaryServerUrl}
        activeSenaryUrl={senaryServerUrl}
        activeSeptenaryUrl={septenaryServerUrl}
        activeStreamDuration={globalTotalDuration || activePartDuration}
        onClose={() => setShowDownloadModal(false)}
        onSuccessToast={(msg) => {
          setToastMessage(msg);
          setTimeout(() => setToastMessage(null), 3000);
        }}
      />

      </div>
    </div>
  );
};

