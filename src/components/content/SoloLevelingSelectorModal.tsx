import React, { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Volume2, 
  Layers, 
  Sparkles, 
  Check, 
  X, 
  Zap, 
  Globe,
  Shield,
  Radio, 
  Crown,
  Play
} from 'lucide-react';

interface LanguageOption {
  code: string;
  name: string;
  badge?: string;
  description?: string;
}

interface SeasonOption {
  index: number;
  title: string;
  episodesCount: number;
  badge?: string;
}

interface SoloLevelingSelectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  triggerRef?: React.RefObject<HTMLElement | null>;
  type: 'language' | 'season' | 'quality' | 'server';
  selectedServer?: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7';
  availableServers?: ('server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7')[];
  onSelectServer?: (server: 'server1' | 'server2' | 'server3' | 'server4' | 'server5' | 'server6' | 'server7') => void;
  isAnime?: boolean;
  // Language props
  languages?: string[];
  activeLanguage?: string;
  onSelectLanguage?: (lang: string) => void;
  // Season props
  seasons?: SeasonOption[];
  selectedSeasonIndex?: number;
  onSelectSeason?: (seasonIndex: number) => void;
  // Quality props
  qualities?: string[];
  activeQuality?: string;
  onSelectQuality?: (qual: string) => void;
  // Context
  contentTitle?: string;
}

export const SoloLevelingSelectorModal: React.FC<SoloLevelingSelectorModalProps> = React.memo(({
  isOpen,
  onClose,
  triggerRef,
  type,
  selectedServer = 'server1',
  availableServers,
  onSelectServer,
  isAnime = false,
  languages = [],
  activeLanguage = '',
  onSelectLanguage,
  seasons = [],
  selectedSeasonIndex = 0,
  onSelectSeason,
  qualities = [],
  activeQuality = 'auto',
  onSelectQuality,
  contentTitle = 'Content'
}) => {
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      // If clicked inside the dropdown modal, do nothing
      if (modalRef.current && modalRef.current.contains(target)) {
        return;
      }
      // If clicked on or inside the trigger button that opens this modal, ignore
      // so the trigger button's own onClick can cleanly toggle it closed
      if (triggerRef?.current && triggerRef.current.contains(target)) {
        return;
      }
      // Also check by data attribute for safety
      if ((target as Element)?.closest?.(`[data-selector-trigger="${type}"]`)) {
        return;
      }

      onClose();
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('touchstart', handleClickOutside);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [isOpen, onClose, triggerRef, type]);

  // Helper to get formatted language metadata
  const getLanguageMeta = (lang: string): LanguageOption => {
    const l = lang.toLowerCase();
    let badge = 'ORIGINAL';
    let description = 'High Fidelity Audio';

    if (l.includes('hindi')) {
      badge = 'HINDI DUB';
      description = 'Studio Master • 5.1 Stereo';
    } else if (l.includes('jap') || l.includes('jp')) {
      badge = 'ORIGINAL JP';
      description = 'Master JP Voice • Hi-Res';
    } else if (l.includes('eng')) {
      badge = 'ENG DUB';
      description = 'English Cast • Clear Audio';
    } else if (l.includes('tamil') || l.includes('telugu')) {
      badge = 'REGIONAL DUB';
      description = 'Regional Audio Stream';
    } else if (l.includes('dual') || l.includes('multi')) {
      badge = 'MULTI AUDIO';
      description = 'Multi-Track Supported';
    }

    return {
      code: lang,
      name: lang,
      badge,
      description
    };
  };

  const getQualityMeta = (q: string) => {
    const clean = q.toLowerCase().trim();
    const baseQ = q.replace(/\s*\[(S1|S2|S3|S4|S5)\]/i, '').trim();

    if (clean === 'auto') {
      return { name: 'Auto (Smart Adaptive)', badge: 'ADAPTIVE', baseQ: 'auto' };
    }
    if (clean.includes('1080')) {
      return { name: '1080p Full HD', badge: 'ULTRA HD', baseQ };
    }
    if (clean.includes('720')) {
      return { name: '720p HD Ready', badge: 'BALANCED', baseQ };
    }
    if (clean.includes('480')) {
      return { name: '480p Standard', badge: 'SMOOTH', baseQ };
    }
    if (clean.includes('360')) {
      return { name: '360p Data Saver', badge: 'FAST LOAD', baseQ };
    }
    return { name: baseQ.toUpperCase(), badge: 'STREAM', baseQ };
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Lightweight GPU-Composited Backdrop below the video player (no backdrop-blur over video to prevent mobile GPU stutter) */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: 'linear' }}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            style={{ willChange: 'opacity', transform: 'translateZ(0)' }}
            className="fixed inset-x-0 bottom-0 top-[min(56.25vw,42vh)] z-[95] bg-black/65"
          />

          {/* Hardware-Accelerated Slide-up Panel anchored directly below the video player */}
          <motion.div
            ref={modalRef}
            onClick={(e) => e.stopPropagation()}
            initial={{ y: '100%' }}
            animate={{
              y: 0,
              transition: { type: 'tween', ease: [0.22, 1, 0.36, 1], duration: 0.22 }
            }}
            exit={{
              y: '100%',
              transition: { type: 'tween', ease: [0.4, 0, 1, 1], duration: 0.16 }
            }}
            style={{ willChange: 'transform', transform: 'translate3d(0,0,0)' }}
            className="fixed inset-x-0 bottom-0 top-[min(56.25vw,42vh)] z-[100] bg-[#101116] text-white rounded-t-2xl border-t border-white/10 shadow-2xl flex flex-col overflow-hidden select-none"
          >
            {/* Top Drag Handle & Header */}
            <div className="px-4 pt-3 pb-3 border-b border-white/10 bg-[#14151c] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                  type === 'quality'
                    ? selectedServer === 'server3'
                      ? 'bg-[#E11D48]/15 border-rose-500/40 text-rose-300'
                      : selectedServer === 'server2'
                      ? 'bg-[#F59E0B]/15 border-amber-500/40 text-amber-300'
                      : 'bg-[#8B5CF6]/15 border-purple-500/40 text-purple-300'
                    : 'bg-[#8B5CF6]/15 border-[#8B5CF6]/40 text-[#A855F7]'
                }`}>
                  {type === 'language' ? (
                    <Volume2 className="w-4 h-4" />
                  ) : type === 'quality' ? (
                    <Sparkles className="w-4 h-4" />
                  ) : type === 'server' ? (
                    <Zap className="w-4 h-4" />
                  ) : (
                    <Layers className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm sm:text-base font-bold text-white truncate">
                      {type === 'language'
                        ? 'Select Audio Language'
                        : type === 'quality'
                        ? 'Select Video Quality'
                        : type === 'server'
                        ? 'Select Streaming Server'
                        : 'Select Season'}
                    </h3>
                  </div>
                  <p className="text-[11px] text-zinc-400 truncate">
                    {type === 'server' && isAnime
                      ? 'High-Speed Multi-Audio Streaming Engine'
                      : `${contentTitle} • Uploaded by MaxPlay Admin`}
                  </p>
                </div>
              </div>

              {/* Close Button */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClose();
                }}
                className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center transition border border-white/10 cursor-pointer shrink-0"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Options List */}
            <div className="p-4 overflow-y-auto flex-1 space-y-2.5 scrollbar-thin scrollbar-thumb-white/10">
              {type === 'server' ? (
                (() => {
                  const allServerOptions = [
                    {
                      id: 'server1' as const,
                      name: 'Server 1 (Fast HLS)',
                      icon: 'zap',
                      badge: '⚡ HLS',
                      description: 'Ultra Low Latency Multi-Audio Stream',
                      pill: '01',
                    },
                    {
                      id: 'server2' as const,
                      name: 'Server 2 (High Speed)',
                      icon: 'globe',
                      badge: '🌍 CDN',
                      description: 'High-Capacity CDN Multi-Audio Stream',
                      pill: '02',
                    },
                    {
                      id: 'server3' as const,
                      name: 'Server 3 (HD Multi-Audio)',
                      icon: 'shield',
                      badge: '🔴 Multi-Audio',
                      description: 'Dedicated Multi-Audio HLS & H.264 MP4 Matrix',
                      pill: '03',
                    },
                    {
                      id: 'server4' as const,
                      name: 'Server 4 (Fast Hybrid)',
                      icon: 'radio',
                      badge: '🧪 Hybrid',
                      description: 'Triple-Engine Hybrid (SSR, Worker HLS & MP4)',
                      pill: '04',
                    },
                    {
                      id: 'server5' as const,
                      name: 'Server 5 (Multi-Engine)',
                      icon: 'sparkles',
                      badge: '👻 6-Engine',
                      description: 'Adaptive Multi-Audio HLS & Multi-Language MP4 Matrix',
                      pill: '05',
                    },
                    {
                      id: 'server6' as const,
                      name: 'Server 6 (7Reels Hybrid)',
                      icon: 'zap',
                      badge: '⚡ 7Reels',
                      description: '11-Server VidBolt + AdRock AES-GCM Multi-Language Hybrid',
                      pill: '06',
                    },
                    {
                      id: 'server7' as const,
                      name: 'Server 7 (ToonPlay Tri)',
                      icon: 'radio',
                      badge: '🌀 ToonPlay',
                      description: 'Ravok Multi-Audio HLS, ReAnime MegaPlay & MovieBox Subtitles',
                      pill: '07',
                    },
                  ];

                  const serverOptions = (availableServers && availableServers.length > 0)
                    ? allServerOptions.filter(srv => availableServers.includes(srv.id))
                    : allServerOptions.filter(srv => srv.id === 'server1');

                  return serverOptions.map((srv) => {
                    const isSelected = selectedServer === srv.id;
                    const isGold = srv.id === 'server2';
                    const isRed = srv.id === 'server3';
                    const isCyan = srv.id === 'server4';
                    const isRose = srv.id === 'server5';
                    const isEmerald = srv.id === 'server6';
                    const isIndigo = srv.id === 'server7';

                    return (
                      <div
                        key={srv.id}
                        onClick={() => {
                          onSelectServer?.(srv.id);
                          onClose();
                        }}
                        className={`group rounded-xl p-3.5 cursor-pointer transition-all duration-150 border flex items-center justify-between ${
                          isSelected
                            ? isGold
                              ? 'bg-gradient-to-r from-[#F59E0B]/20 via-[#D97706]/15 to-transparent border-[#F59E0B] shadow-[0_0_15px_rgba(245,158,11,0.25)]'
                              : isRed
                              ? 'bg-gradient-to-r from-[#EF4444]/20 via-[#DC2626]/15 to-transparent border-[#EF4444] shadow-[0_0_15px_rgba(239,68,68,0.2)]'
                              : isCyan
                              ? 'bg-gradient-to-r from-[#0284C7]/20 via-[#0369A1]/15 to-transparent border-[#38BDF8] shadow-[0_0_15px_rgba(56,189,248,0.25)]'
                              : isRose
                              ? 'bg-gradient-to-r from-[#F43F5E]/20 via-[#BE123C]/15 to-transparent border-[#FB7185] shadow-[0_0_15px_rgba(244,63,94,0.25)]'
                              : isEmerald
                              ? 'bg-gradient-to-r from-[#10B981]/20 via-[#059669]/15 to-transparent border-[#34D399] shadow-[0_0_15px_rgba(16,185,129,0.25)]'
                              : isIndigo
                              ? 'bg-gradient-to-r from-[#6366F1]/20 via-[#4338CA]/15 to-transparent border-[#818CF8] shadow-[0_0_15px_rgba(99,102,241,0.25)]'
                              : 'bg-gradient-to-r from-[#8B5CF6]/20 via-[#6366F1]/15 to-transparent border-[#8B5CF6] shadow-[0_0_15px_rgba(139,92,246,0.2)]'
                            : 'bg-[#181920] hover:bg-[#1e2029] border-white/10'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`w-9 h-9 rounded-lg flex items-center justify-center font-mono text-xs font-bold shrink-0 ${
                              isSelected
                                ? isGold
                                  ? 'bg-gradient-to-br from-[#F59E0B] to-[#D97706] text-black shadow'
                                  : isRed
                                  ? 'bg-gradient-to-br from-[#EF4444] to-[#B91C1C] text-white shadow'
                                  : isCyan
                                  ? 'bg-gradient-to-br from-[#0284C7] to-[#38BDF8] text-white shadow'
                                  : isRose
                                  ? 'bg-gradient-to-br from-[#F43F5E] to-[#BE123C] text-white shadow'
                                  : isEmerald
                                  ? 'bg-gradient-to-br from-[#10B981] to-[#059669] text-white shadow'
                                  : isIndigo
                                  ? 'bg-gradient-to-br from-[#6366F1] to-[#4338CA] text-white shadow'
                                  : 'bg-gradient-to-br from-[#A855F7] to-[#6366F1] text-white shadow'
                                : 'bg-white/5 text-zinc-400 border border-white/10'
                            }`}
                          >
                            {srv.icon === 'globe' ? (
                              <Globe className={`w-4 h-4 ${isSelected ? 'text-black' : 'text-amber-400'}`} />
                            ) : srv.icon === 'shield' ? (
                              <Shield className={`w-4 h-4 ${isSelected ? 'text-white' : 'text-red-400'}`} />
                            ) : srv.icon === 'radio' ? (
                              <Radio className={`w-4 h-4 ${isSelected ? 'text-white' : 'text-sky-400'}`} />
                            ) : srv.icon === 'sparkles' ? (
                              <Sparkles className={`w-4 h-4 ${isSelected ? 'text-white' : 'text-rose-400'}`} />
                            ) : (
                              <Zap className={`w-4 h-4 ${isSelected ? 'fill-current text-white' : 'text-purple-400'}`} />
                            )}
                          </div>

                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-sm text-white truncate flex items-center gap-1.5">
                                {srv.icon === 'globe' ? '🌍' : srv.icon === 'shield' ? '🛡️' : srv.icon === 'radio' ? '🧪' : srv.icon === 'sparkles' ? '👻' : '⚡'} {srv.name}
                              </span>
                              {srv.badge ? (
                                <span
                                  className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
                                    isSelected
                                      ? isGold
                                        ? 'bg-[#F59E0B]/25 text-amber-200 border border-[#F59E0B]/50'
                                        : isCyan
                                        ? 'bg-[#0284C7]/25 text-sky-200 border border-[#38BDF8]/50'
                                        : isRose
                                        ? 'bg-[#F43F5E]/25 text-rose-200 border border-[#FB7185]/50'
                                        : 'bg-[#8B5CF6]/25 text-purple-200 border border-[#8B5CF6]/50'
                                      : 'bg-white/5 text-zinc-400 border border-white/10'
                                  }`}
                                >
                                  {srv.badge}
                                </span>
                              ) : null}
                              {isSelected && (
                                <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border ${
                                  isGold
                                    ? 'bg-[#F59E0B]/20 text-amber-300 border-amber-500/40'
                                    : isCyan
                                    ? 'bg-[#0284C7]/20 text-sky-300 border-sky-500/40'
                                    : isRose
                                    ? 'bg-[#F43F5E]/20 text-rose-300 border-rose-500/40'
                                    : 'bg-white/10 text-white/80 border-white/15'
                                }`}>
                                  ACTIVE
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-zinc-400 mt-0.5 truncate">{srv.description}</p>
                          </div>
                        </div>

                        <div className="shrink-0 ml-3">
                          <div
                            className={`w-5 h-5 rounded-full border flex items-center justify-center transition-all ${
                              isSelected
                                ? isGold
                                  ? 'border-[#F59E0B] bg-[#F59E0B] text-black'
                                  : isRed
                                  ? 'border-[#EF4444] bg-[#EF4444] text-white'
                                  : isCyan
                                  ? 'border-[#38BDF8] bg-[#0284C7] text-white'
                                  : isRose
                                  ? 'border-[#FB7185] bg-[#F43F5E] text-white'
                                  : 'border-[#A855F7] bg-[#A855F7] text-white'
                                : 'border-zinc-500 bg-transparent'
                            }`}
                          >
                            {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                          </div>
                        </div>
                      </div>
                    );
                  });
                })()
              ) : type === 'language' ? (
                (() => {
                  const rawList = languages.length > 0 ? languages : [activeLanguage || 'Hindi'];
                  const cleanBase = (s: string) => s.replace(/\[.*?\]|\(.*?\)/g, '').trim().toLowerCase();
                  const seen = new Set<string>();
                  const uniqueLanguages = rawList.filter(l => {
                    const b = cleanBase(l);
                    if (!b || seen.has(b)) return false;
                    seen.add(b);
                    return true;
                  });
                  return uniqueLanguages.map((lang, index) => {
                    const meta = getLanguageMeta(lang);
                    const cleanCur = (activeLanguage || '').replace(/\[.*?\]|\(.*?\)/g, '').trim().toLowerCase();
                    const cleanTarget = lang.replace(/\[.*?\]|\(.*?\)/g, '').trim().toLowerCase();
                    const isSelected = cleanCur === cleanTarget || activeLanguage.toLowerCase() === lang.toLowerCase();

                  return (
                    <div
                      key={lang}
                      onClick={() => {
                        onSelectLanguage?.(lang);
                        onClose();
                      }}
                      className={`group rounded-xl p-3.5 cursor-pointer transition-all duration-150 border flex items-center justify-between ${
                        isSelected
                          ? 'bg-gradient-to-r from-[#8B5CF6]/20 via-[#6366F1]/15 to-transparent border-[#8B5CF6] shadow-[0_0_15px_rgba(139,92,246,0.2)]'
                          : 'bg-[#181920] hover:bg-[#1e2029] border-white/10'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center font-mono text-xs font-bold shrink-0 ${
                            isSelected
                              ? 'bg-gradient-to-br from-[#A855F7] to-[#6366F1] text-white shadow'
                              : 'bg-white/5 text-zinc-400 border border-white/10'
                          }`}
                        >
                          0{index + 1}
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-sm text-white truncate">
                              {meta.name}
                            </span>
                            <span
                              className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
                                isSelected
                                  ? 'bg-[#8B5CF6]/25 text-purple-200 border border-[#8B5CF6]/50'
                                  : 'bg-white/5 text-zinc-400 border border-white/10'
                              }`}
                            >
                              {meta.badge}
                            </span>
                          </div>
                          <p className="text-xs text-zinc-400 mt-0.5 truncate">{meta.description}</p>
                        </div>
                      </div>

                      <div className="shrink-0 ml-3">
                        <div
                          className={`w-5 h-5 rounded-full border flex items-center justify-center transition-all ${
                            isSelected
                              ? 'border-[#A855F7] bg-[#A855F7] text-white'
                              : 'border-zinc-500 bg-transparent'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                        </div>
                      </div>
                    </div>
                  );
                })
              })()
              ) : type === 'quality' ? (
                (() => {
                  const currentQualities = qualities.filter(q => !q.match(/\[(S1|S2|S3|S4|S5)\]/i));

                  const activeTheme = {
                    border: 'border-[#8B5CF6]',
                    bg: 'bg-gradient-to-r from-[#8B5CF6]/20 via-[#6366F1]/15 to-transparent',
                    shadow: 'shadow-[0_0_15px_rgba(139,92,246,0.25)]',
                    pill: 'bg-gradient-to-r from-[#8B5CF6] to-[#6D28D9] text-white border-purple-300/60',
                    badge: 'bg-purple-500/20 text-purple-200 border-purple-400/40',
                    check: 'border-[#8B5CF6] bg-[#8B5CF6] text-white',
                  };

                  return (
                    <div className="space-y-2.5">
                      <div className="px-1 py-0.5 flex items-center justify-between text-xs">
                        <span className="font-extrabold text-white/90 uppercase tracking-wide flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-purple-400 animate-pulse" />
                          Stream Qualities
                        </span>
                        <span className="text-[10px] text-zinc-400 font-medium">Instant Switch</span>
                      </div>

                      {currentQualities.map((q, index) => {
                        const meta = getQualityMeta(q);
                        const isSelected = (activeQuality || 'auto').toLowerCase() === meta.baseQ.toLowerCase();

                        return (
                          <div
                            key={q}
                            onClick={() => {
                              onSelectQuality?.(q);
                              onClose();
                            }}
                            className={`group rounded-xl p-3.5 cursor-pointer transition-all duration-150 border flex items-center justify-between ${
                              isSelected
                                ? `${activeTheme.bg} ${activeTheme.border} ${activeTheme.shadow}`
                                : 'bg-[#181920] hover:bg-[#1e2029] border-white/10'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div
                                className={`w-8 h-8 rounded-lg flex items-center justify-center font-mono text-xs font-bold shrink-0 ${
                                  isSelected
                                    ? activeTheme.pill
                                    : 'bg-white/5 text-zinc-400 border border-white/10'
                                }`}
                              >
                                {q.toLowerCase() === 'auto' ? 'AI' : `0${index}`}
                              </div>

                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-bold text-sm text-white truncate">
                                    {meta.name}
                                  </span>
                                  <span
                                    className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
                                      isSelected
                                        ? activeTheme.badge
                                        : 'bg-white/5 text-zinc-400 border border-white/10'
                                    }`}
                                  >
                                    {meta.badge}
                                  </span>
                                  {isSelected && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-white/10 text-white/80 border border-white/15">
                                      ACTIVE
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="shrink-0 ml-3">
                              <div
                                className={`w-5 h-5 rounded-full border flex items-center justify-center transition-all ${
                                  isSelected
                                    ? activeTheme.check
                                    : 'border-zinc-500 bg-transparent'
                                }`}
                              >
                                {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()
              ) : (
                seasons.map((season) => {
                  const isSelected = selectedSeasonIndex === season.index;

                  return (
                    <div
                      key={season.index}
                      onClick={() => {
                        onSelectSeason?.(season.index);
                        onClose();
                      }}
                      className={`group rounded-xl p-3.5 cursor-pointer transition-all duration-150 border flex items-center justify-between ${
                        isSelected
                          ? 'bg-gradient-to-r from-[#8B5CF6]/20 via-[#6366F1]/15 to-transparent border-[#8B5CF6] shadow-[0_0_15px_rgba(139,92,246,0.2)]'
                          : 'bg-[#181920] hover:bg-[#1e2029] border-white/10'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center font-mono text-xs font-bold shrink-0 ${
                            isSelected
                              ? 'bg-gradient-to-br from-[#A855F7] to-[#6366F1] text-white shadow'
                              : 'bg-white/5 text-zinc-400 border border-white/10'
                          }`}
                        >
                          S{season.index + 1}
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-sm text-white truncate">
                              {season.title}
                            </span>
                            <span className="text-[11px] text-zinc-400">
                              ({season.episodesCount} Episodes)
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 ml-3">
                        <div
                          className={`w-5 h-5 rounded-full border flex items-center justify-center transition-all ${
                            isSelected
                              ? 'border-[#A855F7] bg-[#A855F7] text-white'
                              : 'border-zinc-500 bg-transparent'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
});
