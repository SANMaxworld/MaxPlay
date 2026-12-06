import React from 'react';

interface CreativeBufferingLoaderProps {
  label?: string | null;
  subLabel?: string | null;
  variant?: 'pill' | 'minimal';
}

/**
 * Creative kinetic morphing buffering loader inspired by Material You / Google geometric shape transitions.
 */
export const CreativeBufferingLoader: React.FC<CreativeBufferingLoaderProps> = React.memo(({
  label,
  subLabel,
  variant = 'minimal',
}) => {
  return (
    <div className="flex flex-col items-center justify-center gap-3 select-none">
      <div
        className={
          variant === 'pill'
            ? 'flex flex-col items-center gap-3 px-5 py-4 rounded-2xl bg-black/75 border border-white/10 shadow-2xl backdrop-blur-md'
            : 'flex flex-col items-center gap-2.5'
        }
      >
        <div className="relative w-14 h-14 flex items-center justify-center">
          {/* Outer segmented Google-inspired multi-color orbital sweep */}
          <svg
            className="w-14 h-14 maxplay-orbit-spin drop-shadow-[0_0_12px_rgba(139,92,246,0.45)]"
            viewBox="0 0 64 64"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="32"
              cy="32"
              r="26"
              stroke="rgba(255,255,255,0.10)"
              strokeWidth="4"
            />
            <circle
              cx="32"
              cy="32"
              r="26"
              stroke="url(#maxplayKineticGrad)"
              strokeWidth="4.2"
              strokeLinecap="round"
              strokeDasharray="56 108"
              className="maxplay-arc-dash"
            />
            <defs>
              <linearGradient id="maxplayKineticGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#38BDF8" />
                <stop offset="35%" stopColor="#8B5CF6" />
                <stop offset="70%" stopColor="#EC4899" />
                <stop offset="100%" stopColor="#10B981" />
              </linearGradient>
            </defs>
          </svg>

          {/* Center morphing geometric token (circle -> squircle -> diamond -> hexagon-pill) */}
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="w-5 h-5 maxplay-morph-core shadow-lg shadow-purple-500/40" />
          </div>
        </div>

        {/* 4-dot wave bar */}
        <div className="flex items-center gap-1.5" aria-hidden="true">
          <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8] maxplay-dot-bounce [animation-delay:0ms]" />
          <span className="w-1.5 h-1.5 rounded-full bg-[#8B5CF6] maxplay-dot-bounce [animation-delay:140ms]" />
          <span className="w-1.5 h-1.5 rounded-full bg-[#EC4899] maxplay-dot-bounce [animation-delay:280ms]" />
          <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] maxplay-dot-bounce [animation-delay:420ms]" />
        </div>

        {label ? (
          <span className="text-xs sm:text-sm font-bold text-white tracking-wide bg-black/80 px-3.5 py-1 rounded-full border border-white/15 shadow-lg text-center">
            {label}
          </span>
        ) : null}
        {subLabel ? (
          <span className="text-[11px] font-medium text-zinc-300/90 tracking-wide text-center">
            {subLabel}
          </span>
        ) : null}
      </div>
    </div>
  );
});
