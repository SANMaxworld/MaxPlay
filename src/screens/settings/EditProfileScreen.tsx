import React, { useState, useRef, useEffect } from 'react';
import { 
  ArrowLeft, 
  Camera, 
  Check, 
  Upload, 
  Trash2, 
  Lock, 
  Sparkles, 
  User, 
  Mail, 
  Calendar, 
  Info,
  Loader2,
  Image as ImageIcon,
  ChevronRight,
  X,
  Film
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { ContentVault } from '../../services/contentVault';
import { useAuth } from '../../hooks/useAuth';

interface EditProfileScreenProps {
  onBack: () => void;
}

export interface AvatarItem {
  id: string;
  name: string;
  url: string;
}

export interface AvatarGroup {
  id: string;
  title: string;
  order: number;
  avatars: AvatarItem[];
}

// Default categorized preset avatar groups (used only when Admin has not saved custom groups yet)
const DEFAULT_AVATAR_GROUPS: AvatarGroup[] = [
  {
    id: 'grp-1',
    title: 'Anime & Movie Legends',
    order: 1,
    avatars: [
      { id: 'av-1', name: 'Gojo Satoru', url: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=200&auto=format&fit=crop&q=80' },
      { id: 'av-2', name: 'Cyberpunk Red', url: 'https://images.unsplash.com/photo-1566492031773-4f4e44671857?w=200&auto=format&fit=crop&q=80' },
      { id: 'av-3', name: 'Neon Samurai', url: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=200&auto=format&fit=crop&q=80' },
      { id: 'av-4', name: 'Cinema Buff', url: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=200&auto=format&fit=crop&q=80' },
      { id: 'av-5', name: 'Anime Girl', url: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=200&auto=format&fit=crop&q=80' },
      { id: 'av-6', name: 'Retro Gamer', url: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=200&auto=format&fit=crop&q=80' },
    ],
  },
];

const normalizeAvatarGroups = (rawGroups: any[]): AvatarGroup[] => {
  if (!Array.isArray(rawGroups)) return [];
  return rawGroups
    .filter((g: any) => g && Array.isArray(g.avatars) && g.avatars.length > 0)
    .map((g: any, idx: number) => {
      const rawTitle = (g.title || '').trim();
      const normalizedTitle =
        !rawTitle || rawTitle.toLowerCase() === 'jujutsu kaisen & anime legends'
          ? idx === 0
            ? 'Anime & Movie Legends'
            : `Collection #${idx + 1}`
          : rawTitle;
      return {
        id: g.id || `grp-${idx + 1}`,
        title: normalizedTitle,
        order: typeof g.order === 'number' ? g.order : idx + 1,
        avatars: g.avatars
          .filter((a: any) => a && typeof a.url === 'string' && a.url.trim().length > 0)
          .map((a: any, aIdx: number) => ({
            id: a.id || `av-${idx + 1}-${aIdx + 1}`,
            name: (a.name || `Character ${aIdx + 1}`).trim(),
            url: a.url.trim(),
          })),
      };
    })
    .filter((g: AvatarGroup) => g.avatars.length > 0)
    .sort((a: AvatarGroup, b: AvatarGroup) => a.order - b.order);
};

const loadCachedAvatarGroups = (): AvatarGroup[] => {
  try {
    const raw = localStorage.getItem('maxplay_avatar_presets_cache');
    if (raw) {
      const parsed = JSON.parse(raw);
      const valid = normalizeAvatarGroups(parsed);
      if (valid.length > 0) return valid;
    }
  } catch {}
  return DEFAULT_AVATAR_GROUPS;
};

const BIO_TAG_SUGGESTIONS = [
  '🎬 Anime & Series Buff',
  '🍿 Weekend 4K Movie Binger',
  '🎌 J-Drama & K-Drama Fan',
  '⭐ Cinephile & Reviewer',
  '⚡ Action & Sci-Fi Enthusiast',
  '🎧 High Fidelity Sound Lover',
];

export const EditProfileScreen: React.FC<EditProfileScreenProps> = ({ onBack }) => {
  const { user, updateProfile } = useAuth();

  const fileInputRef = useRef<HTMLInputElement>(null);

  const [displayName, setDisplayName] = useState(user?.displayName || 'MaxPlay User');
  const [photoURL, setPhotoURL] = useState(user?.photoURL || '');
  const [email] = useState(user?.email || 'user@maxplay.app');
  const [gender, setGender] = useState<'Male' | 'Female' | 'Other'>((user?.gender as any) || 'Male');
  const [age, setAge] = useState<number>(user?.age || 20);
  const [bio, setBio] = useState(user?.bio || '');
  
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [toastMessage, setToastMessage] = useState(null as string | null);
  const [avatarGroups, setAvatarGroups] = useState<AvatarGroup[]>(() => loadCachedAvatarGroups());
  const [showMoreAvatarsModal, setShowMoreAvatarsModal] = useState(false);

  // Subscribe to Admin-configured Preset Avatar Groups via ContentVault (0 live onSnapshot!)
  useEffect(() => {
    ContentVault.initialize().catch(() => {});
    ContentVault.fetchDocCached<any>('settings', 'avatar_presets', 'avatar_presets')
      .then((data) => {
        const rawGroups = Array.isArray(data) ? data : data?.groups;
        if (rawGroups) {
          const validGroups = normalizeAvatarGroups(rawGroups);
          if (validGroups.length > 0) {
            setAvatarGroups(validGroups);
            try {
              localStorage.setItem('maxplay_avatar_presets_cache', JSON.stringify(validGroups));
            } catch {}
          }
        }
      })
      .catch(() => {});

    const unsub = ContentVault.subscribeConfig<any>(
      'avatar_presets',
      null,
      (data) => {
        const rawGroups = Array.isArray(data) ? data : data?.groups;
        if (rawGroups) {
          const validGroups = normalizeAvatarGroups(rawGroups);
          if (validGroups.length > 0) {
            setAvatarGroups(validGroups);
            try {
              localStorage.setItem('maxplay_avatar_presets_cache', JSON.stringify(validGroups));
            } catch {}
            return;
          }
        }
        setAvatarGroups(loadCachedAvatarGroups());
      }
    );

    const onStorageSync = (e: StorageEvent) => {
      if (e.key === 'maxplay_avatar_presets_cache') {
        setAvatarGroups(loadCachedAvatarGroups());
      }
    };
    window.addEventListener('storage', onStorageSync);

    return () => {
      unsub();
      window.removeEventListener('storage', onStorageSync);
    };
  }, []);

  // Sync state if user changes
  useEffect(() => {
    if (user) {
      setDisplayName(user.displayName || 'MaxPlay User');
      setPhotoURL(user.photoURL || '');
      setGender((user.gender as any) || 'Male');
      setAge(user.age || 20);
      setBio(user.bio || '');
    }
  }, [user]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Helper to resize image to max 400x400 for efficient client storage
  const processImageFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      showToast('Please select a valid image file (JPG, PNG, WebP)');
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const MAX_DIM = 400;
        let width = img.width;
        let height = img.height;

        if (width > height) {
          if (width > MAX_DIM) {
            height *= MAX_DIM / width;
            width = MAX_DIM;
          }
        } else {
          if (height > MAX_DIM) {
            width *= MAX_DIM / height;
            height = MAX_DIM;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
          setPhotoURL(dataUrl);
          showToast('Custom photo selected from gallery!');
        }
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processImageFile(file);
    }
    // reset input value so re-selecting the same file works
    if (e.target) e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processImageFile(file);
    }
  };

  const triggerGalleryPicker = () => {
    fileInputRef.current?.click();
  };

  const handleRemovePhoto = () => {
    setPhotoURL('');
    showToast('Photo removed. Using default avatar.');
  };

  const handleTagClick = (tag: string) => {
    if (bio.includes(tag)) return;
    const separator = bio.trim() ? ' • ' : '';
    const newBio = `${bio.trim()}${separator}${tag}`;
    if (newBio.length <= 200) {
      setBio(newBio);
    } else {
      setBio(tag);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      showToast('Please enter a valid display name');
      return;
    }

    setIsSaving(true);
    try {
      await updateProfile({
        displayName: displayName.trim(),
        photoURL: photoURL.trim(),
        gender,
        age: Math.max(1, Math.min(120, Number(age) || 18)),
        bio: bio.trim(),
      });
      setIsSaved(true);
      showToast('Profile updated successfully!');
      setTimeout(() => {
        setIsSaved(false);
        onBack();
      }, 700);
    } catch (err) {
      console.error('Error saving profile:', err);
      showToast('Failed to save profile. Try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto bg-[#0A0A0A] p-4 text-left select-none scrollbar-none pb-28 md:pb-12">
      {/* Hidden Native File Input for Gallery / Device Storage */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        onChange={handleFileChange}
        className="hidden"
        id="profile-gallery-upload-input"
      />

      {/* STICKY TOP HEADER */}
      <div className="flex items-center justify-between py-2 border-b border-[#1C1C1E] pb-3 sticky top-0 bg-[#0A0A0A]/90 backdrop-blur-md z-20">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            type="button"
            className="rounded-full p-2 text-white hover:bg-[#1C1C1E] active:scale-95 transition cursor-pointer"
            title="Go back"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <h2 className="text-lg font-extrabold text-white">Edit Profile</h2>
            <p className="text-[11px] text-[#A1A1AA]">Customize avatar, bio and account details</p>
          </div>
        </div>

        <button
          onClick={handleSave}
          disabled={isSaving}
          type="button"
          className={`flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition cursor-pointer ${
            isSaved
              ? 'bg-[#10B981] text-white shadow-md'
              : 'bg-gradient-to-r from-[#8B5CF6] to-[#06B6D4] text-white shadow-md hover:opacity-90 active:scale-95'
          }`}
        >
          {isSaving ? (
            <Loader2 className="h-4 w-4 animate-spin text-white" />
          ) : isSaved ? (
            <>
              <Check className="h-4 w-4 stroke-[3]" />
              <span>Saved</span>
            </>
          ) : (
            <span>Save</span>
          )}
        </button>
      </div>

      <form onSubmit={handleSave} className="mt-6 flex flex-col gap-6 max-w-xl mx-auto w-full">
        {/* AVATAR UPLOAD & SELECTION SECTION */}
        <div className="flex flex-col items-center justify-center rounded-2xl bg-[#141416] p-5 border border-[#27272A] shadow-lg">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className="relative group cursor-pointer"
            onClick={triggerGalleryPicker}
            title="Click or drag & drop to choose custom photo from gallery"
          >
            <div
              className={`h-28 w-28 overflow-hidden rounded-full border-3 transition-all duration-200 shadow-xl flex items-center justify-center ${
                isDragging
                  ? 'border-[#06B6D4] scale-105 ring-4 ring-[#06B6D4]/30'
                  : 'border-[#8B5CF6] group-hover:border-[#06B6D4] group-hover:scale-102'
              }`}
            >
              {photoURL ? (
                <img
                  src={photoURL || undefined}
                  alt={displayName}
                  className="h-full w-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="h-full w-full bg-gradient-to-tr from-[#8B5CF6] via-[#6366F1] to-[#06B6D4] flex items-center justify-center text-3xl font-black text-white">
                  {(displayName || 'U').charAt(0).toUpperCase()}
                </div>
              )}
            </div>

            {/* Camera Floating Badge */}
            <div className="absolute bottom-0 right-0 flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-r from-[#06B6D4] to-[#3B82F6] text-black shadow-xl ring-2 ring-[#0A0A0A] group-hover:scale-110 active:scale-95 transition">
              <Camera className="h-4 w-4 text-black stroke-[2.5]" />
            </div>
          </div>

          <div className="mt-3 text-center">
            <button
              type="button"
              onClick={triggerGalleryPicker}
              className="text-xs font-bold text-white group-hover:text-[#06B6D4] hover:underline flex items-center gap-1.5 justify-center cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5 text-[#06B6D4]" />
              <span>Tap to change photo (Gallery / Storage)</span>
            </button>
            <p className="text-[11px] text-[#71717A] mt-0.5">
              Supports JPG, PNG, WebP or drag & drop from computer
            </p>
          </div>

          {/* Quick Action Buttons for Photo */}
          <div className="mt-4 flex items-center gap-2">
            <button
              type="button"
              onClick={triggerGalleryPicker}
              className="flex items-center gap-1.5 rounded-xl bg-[#27272A] hover:bg-[#3F3F46] px-3 py-1.5 text-xs font-semibold text-white transition cursor-pointer"
            >
              <ImageIcon className="h-3.5 w-3.5 text-[#8B5CF6]" />
              <span>Browse Gallery</span>
            </button>

            {photoURL && (
              <button
                type="button"
                onClick={handleRemovePhoto}
                className="flex items-center gap-1.5 rounded-xl bg-[#27272A] hover:bg-[#EF4444]/20 hover:text-[#EF4444] px-3 py-1.5 text-xs font-semibold text-[#A1A1AA] transition cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Remove Photo</span>
              </button>
            )}
          </div>

          {/* PRESET AVATARS CAROUSEL (#1 Featured Collection + More Button) */}
          <div className="mt-5 w-full pt-4 border-t border-[#27272A]/70">
            <div className="flex items-center justify-between mb-2.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <Sparkles className="h-3.5 w-3.5 text-[#A78BFA] shrink-0" />
                <span className="text-[11.5px] font-extrabold text-white tracking-wide truncate">
                  {avatarGroups[0]?.title || 'Anime & Movie Legends'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowMoreAvatarsModal(true)}
                className="flex items-center gap-0.5 text-[11px] font-bold text-[#A78BFA] hover:text-white bg-[#8B5CF6]/15 hover:bg-[#8B5CF6]/25 border border-[#8B5CF6]/30 px-2.5 py-1 rounded-full transition active:scale-95 cursor-pointer shrink-0"
              >
                <span>More</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex items-center gap-3 overflow-x-auto pb-1 scrollbar-none">
              {(avatarGroups[0]?.avatars || []).map((avatar) => (
                <button
                  key={avatar.id}
                  type="button"
                  onClick={() => {
                    setPhotoURL(avatar.url);
                    showToast(`Selected ${avatar.name} avatar!`);
                  }}
                  className={`relative flex-shrink-0 h-12 w-12 rounded-full overflow-hidden border-2 transition-all cursor-pointer ${
                    photoURL === avatar.url
                      ? 'border-[#06B6D4] ring-2 ring-[#06B6D4]/40 scale-105'
                      : 'border-white/15 opacity-85 hover:opacity-100 hover:scale-105'
                  }`}
                  title={avatar.name}
                >
                  <img
                    src={avatar.url || undefined}
                    alt={avatar.name}
                    className="h-full w-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* ACCOUNT CREDENTIALS / NON-EDITABLE EMAIL */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-[#A1A1AA] flex items-center gap-1.5">
              <Mail className="h-3.5 w-3.5 text-[#06B6D4]" />
              <span>Login Email Address</span>
            </label>
            <span className="flex items-center gap-1 text-[10px] font-semibold text-[#10B981] bg-[#10B981]/10 px-2 py-0.5 rounded-md">
              <Lock className="h-2.5 w-2.5" />
              <span>Verified Login</span>
            </span>
          </div>
          <div className="relative">
            <input
              type="email"
              value={email}
              disabled
              readOnly
              className="w-full rounded-2xl bg-[#141416]/70 px-4 py-3 text-sm font-semibold text-[#9CA3AF] border border-[#27272A] cursor-not-allowed select-text shadow-inner"
            />
          </div>
          <p className="text-[10px] text-[#6B7280] flex items-center gap-1">
            <Info className="h-3 w-3 shrink-0" />
            <span>Email is linked to your login session and used for account recovery.</span>
          </p>
        </div>

        {/* DISPLAY NAME */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-bold text-[#A1A1AA] flex items-center gap-1.5">
            <User className="h-3.5 w-3.5 text-[#8B5CF6]" />
            <span>Display Name</span>
          </label>
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            maxLength={40}
            className="w-full rounded-2xl bg-[#141416] px-4 py-3 text-sm font-semibold text-white border border-[#27272A] focus:border-[#8B5CF6] focus:outline-none transition shadow-inner"
            placeholder="Enter your profile name"
            required
          />
        </div>

        {/* GENDER & AGE ROW */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Gender */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-bold text-[#A1A1AA]">Gender</label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setGender('Male')}
                className={`flex items-center justify-center gap-1 rounded-2xl py-2.5 text-xs font-bold transition cursor-pointer border ${
                  gender === 'Male'
                    ? 'bg-[#3B82F6]/20 text-[#3B82F6] border-[#3B82F6] shadow-sm'
                    : 'bg-[#141416] text-[#71717A] border-[#27272A] hover:text-white'
                }`}
              >
                <span>♂ Male</span>
              </button>

              <button
                type="button"
                onClick={() => setGender('Female')}
                className={`flex items-center justify-center gap-1 rounded-2xl py-2.5 text-xs font-bold transition cursor-pointer border ${
                  gender === 'Female'
                    ? 'bg-[#EC4899]/20 text-[#EC4899] border-[#EC4899] shadow-sm'
                    : 'bg-[#141416] text-[#71717A] border-[#27272A] hover:text-white'
                }`}
              >
                <span>♀ Female</span>
              </button>

              <button
                type="button"
                onClick={() => setGender('Other')}
                className={`flex items-center justify-center gap-1 rounded-2xl py-2.5 text-xs font-bold transition cursor-pointer ${
                  gender === 'Other'
                    ? 'bg-transparent text-white border-2 border-white shadow-sm'
                    : 'bg-[#141416] text-[#71717A] border border-[#27272A] hover:text-white'
                }`}
              >
                <span>⚧ Other</span>
              </button>
            </div>
          </div>

          {/* Age Selection with Stepper and Quick Chips */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-[#A1A1AA] flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-[#06B6D4]" />
                <span>Age</span>
              </label>
              <span className="text-xs font-extrabold text-[#06B6D4] bg-[#06B6D4]/10 px-2 py-0.5 rounded-md">
                {age} yrs
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAge((prev) => Math.max(10, prev - 1))}
                className="h-11 w-11 rounded-2xl bg-[#141416] border border-[#27272A] flex items-center justify-center text-lg font-bold text-white hover:bg-[#27272A] active:scale-95 transition cursor-pointer"
                title="Decrease age"
              >
                -
              </button>

              <input
                type="number"
                value={age}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  if (!isNaN(val)) {
                    setAge(Math.max(1, Math.min(120, val)));
                  }
                }}
                min={1}
                max={120}
                className="flex-1 rounded-2xl bg-[#141416] h-11 text-center text-sm font-extrabold text-white border border-[#27272A] focus:border-[#8B5CF6] focus:outline-none transition shadow-inner"
              />

              <button
                type="button"
                onClick={() => setAge((prev) => Math.min(120, prev + 1))}
                className="h-11 w-11 rounded-2xl bg-[#141416] border border-[#27272A] flex items-center justify-center text-lg font-bold text-white hover:bg-[#27272A] active:scale-95 transition cursor-pointer"
                title="Increase age"
              >
                +
              </button>
            </div>

            {/* Quick Age Chips */}
            <div className="flex items-center gap-1.5 mt-1">
              {[15, 18, 21, 25, 30].map((presetAge) => (
                <button
                  key={presetAge}
                  type="button"
                  onClick={() => setAge(presetAge)}
                  className={`flex-1 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer ${
                    age === presetAge
                      ? 'bg-[#06B6D4] text-black font-extrabold'
                      : 'bg-[#141416] text-[#A1A1AA] hover:text-white border border-[#27272A]'
                  }`}
                >
                  {presetAge}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* BIO SECTION */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-[#A1A1AA]">Bio / About You</label>
            <span className={`text-[10px] font-mono ${bio.length > 180 ? 'text-[#EF4444]' : 'text-[#71717A]'}`}>
              {bio.length} / 200
            </span>
          </div>

          <textarea
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            rows={3}
            maxLength={200}
            className="w-full rounded-2xl bg-[#141416] px-4 py-3 text-sm font-medium text-white border border-[#27272A] focus:border-[#8B5CF6] focus:outline-none transition resize-none shadow-inner"
            placeholder="Share your favorite genres, streaming mood, anime titles, or cinema favorites..."
          />

          {/* Quick Bio Tag Suggestion Chips */}
          <div className="mt-1 flex flex-wrap gap-1.5">
            {BIO_TAG_SUGGESTIONS.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => handleTagClick(tag)}
                className="rounded-lg bg-[#1C1C1E] hover:bg-[#27272A] px-2.5 py-1 text-[10px] font-medium text-[#A1A1AA] hover:text-white border border-[#27272A] transition cursor-pointer"
              >
                + {tag}
              </button>
            ))}
          </div>
        </div>

        {/* SUBMIT BUTTON */}
        <button
          type="submit"
          disabled={isSaving}
          className="mt-2 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#7C3AED] via-[#8B5CF6] to-[#06B6D4] py-4 text-sm font-extrabold text-white shadow-xl shadow-purple-600/30 hover:opacity-95 active:scale-98 transition cursor-pointer"
        >
          {isSaving ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Saving Profile...</span>
            </>
          ) : isSaved ? (
            <>
              <Check className="h-4 w-4 stroke-[3]" />
              <span>Profile Saved Successfully!</span>
            </>
          ) : (
            <span>Save Profile Changes</span>
          )}
        </button>
      </form>

      {/* CATEGORIZED PRESET AVATARS BOTTOM-SHEET MODAL */}
      <AnimatePresence>
        {showMoreAvatarsModal && (
          <div className="fixed inset-0 z-50 flex items-end justify-center">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: 0.16 } }}
              exit={{ opacity: 0, transition: { duration: 0.14 } }}
              onClick={() => setShowMoreAvatarsModal(false)}
              className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            />
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0, transition: { type: 'tween', ease: [0.22, 1, 0.36, 1], duration: 0.22 } }}
              exit={{ y: '100%', transition: { type: 'tween', ease: [0.4, 0, 1, 1], duration: 0.16 } }}
              className="relative z-10 w-full max-w-xl max-h-[82vh] flex flex-col rounded-t-3xl bg-[#121318] border-t border-white/15 shadow-2xl overflow-hidden"
            >
              <div className="w-10 h-1 bg-white/20 rounded-full mx-auto mt-3 mb-1 shrink-0" />
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 shrink-0">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[#A78BFA]" />
                  <div>
                    <h3 className="text-sm font-extrabold text-white">Choose Character Avatar</h3>
                    <p className="text-[11px] text-zinc-400">Official Movie & Series Avatar Collections</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowMoreAvatarsModal(false)}
                  className="p-2 rounded-full bg-white/5 hover:bg-white/10 text-zinc-300 transition cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-6 scrollbar-none">
                {avatarGroups.map((group, gIdx) => (
                  <div key={group.id || gIdx} className="space-y-3">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-[#8B5CF6]/20 border border-[#8B5CF6]/40 text-[10px] font-black text-[#A78BFA]">
                        #{gIdx + 1}
                      </span>
                      <Film className="h-3.5 w-3.5 text-[#06B6D4]" />
                      <h4 className="text-xs font-extrabold text-white tracking-wide uppercase">
                        {group.title}
                      </h4>
                    </div>
                    <div className="grid grid-cols-4 sm:grid-cols-5 gap-3">
                      {group.avatars.map((avatar) => {
                        const isSelected = photoURL === avatar.url;
                        return (
                          <button
                            key={avatar.id}
                            type="button"
                            onClick={() => {
                              setPhotoURL(avatar.url);
                              showToast(`Selected ${avatar.name}!`);
                              setShowMoreAvatarsModal(false);
                            }}
                            className="flex flex-col items-center gap-1.5 group cursor-pointer"
                          >
                            <div
                              className={`relative w-16 h-16 rounded-full overflow-hidden border-2 transition-all ${
                                isSelected
                                  ? 'border-[#06B6D4] ring-3 ring-[#06B6D4]/35 scale-105'
                                  : 'border-white/15 group-hover:border-[#8B5CF6] group-hover:scale-105'
                              }`}
                            >
                              <img
                                src={avatar.url}
                                alt={avatar.name}
                                className="w-full h-full object-cover"
                                referrerPolicy="no-referrer"
                              />
                              {isSelected && (
                                <div className="absolute inset-0 bg-black/35 flex items-center justify-center">
                                  <Check className="w-5 h-5 text-[#06B6D4] stroke-[3]" />
                                </div>
                              )}
                            </div>
                            <span className="text-[10.5px] font-semibold text-zinc-300 group-hover:text-white text-center line-clamp-1 w-full">
                              {avatar.name}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* FLOATING TOAST NOTIFICATION */}
      {toastMessage && (
        <div className="fixed bottom-10 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-2xl bg-[#1C1C1E] px-4 py-3 text-xs font-bold text-white border border-[#3F3F46] shadow-2xl animate-in fade-in slide-in-from-bottom-4 duration-200">
          <Sparkles className="h-4 w-4 text-[#06B6D4]" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
};
