/**
 * MaxPlay Spatial D-Pad, Smart TV Remote & PC Keyboard Navigation Engine.
 * Supports Android TV D-Pad (via MainActivity dispatchKeyEvent -> window.__onMaxPlayTvKey),
 * Smart TV web browsers (Tizen/WebOS/AndroidTV), and PC keyboards (Arrows, Enter, Space, F, M, J/L, Media keys).
 */

type Direction = 'up' | 'down' | 'left' | 'right';

let installed = false;

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    const type = (el as HTMLInputElement).type;
    return type !== 'button' && type !== 'submit' && type !== 'checkbox' && type !== 'radio' && type !== 'range';
  }
  return (el as HTMLElement).isContentEditable === true;
}

function getFocusableElements(): HTMLElement[] {
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [role="button"]:not([aria-disabled="true"]), [tabindex]:not([tabindex="-1"])'
    )
  );
  return candidates.filter((el) => {
    if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.opacity !== '0';
  });
}

function moveSpatialFocus(dir: Direction): boolean {
  const focusables = getFocusableElements();
  if (focusables.length === 0) return false;

  const active = document.activeElement as HTMLElement | null;
  if (!active || !focusables.includes(active)) {
    const first = focusables[0];
    first.focus({ preventScroll: false });
    first.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    return true;
  }

  const cur = active.getBoundingClientRect();
  const cx = cur.left + cur.width / 2;
  const cy = cur.top + cur.height / 2;

  let bestEl: HTMLElement | null = null;
  let bestScore = Infinity;

  for (const cand of focusables) {
    if (cand === active) continue;
    const r = cand.getBoundingClientRect();
    const rx = r.left + r.width / 2;
    const ry = r.top + r.height / 2;
    const dx = rx - cx;
    const dy = ry - cy;

    let valid = false;
    let primaryDist = 0;
    let secondaryDist = 0;

    if (dir === 'right' && dx > 4) {
      valid = true;
      primaryDist = dx;
      secondaryDist = Math.abs(dy);
    } else if (dir === 'left' && dx < -4) {
      valid = true;
      primaryDist = -dx;
      secondaryDist = Math.abs(dy);
    } else if (dir === 'down' && dy > 4) {
      valid = true;
      primaryDist = dy;
      secondaryDist = Math.abs(dx);
    } else if (dir === 'up' && dy < -4) {
      valid = true;
      primaryDist = -dy;
      secondaryDist = Math.abs(dx);
    }

    if (!valid) continue;
    // Penalize off-axis items so row/column navigation feels natural on TV remotes
    const score = primaryDist + secondaryDist * 2.4;
    if (score < bestScore) {
      bestScore = score;
      bestEl = cand;
    }
  }

  if (bestEl) {
    bestEl.focus({ preventScroll: true });
    bestEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    return true;
  }
  return false;
}

function getActiveVideoElement(): HTMLVideoElement | null {
  const videos = Array.from(document.querySelectorAll<HTMLVideoElement>('video'));
  return (
    videos.find((v) => !v.paused && v.readyState > 0) ||
    videos.find((v) => {
      const r = v.getBoundingClientRect();
      return r.width > 120 && r.height > 80 && Boolean(v.currentSrc || v.src);
    }) ||
    null
  );
}

function isFullscreenVideoActive(): boolean {
  if (document.fullscreenElement) return true;
  const v = getActiveVideoElement();
  if (!v) return false;
  const r = v.getBoundingClientRect();
  return r.width >= window.innerWidth * 0.85 && r.height >= window.innerHeight * 0.65;
}

function handleMediaShortcut(action: string): boolean {
  const v = getActiveVideoElement();
  if (action === 'play_pause') {
    if (v) {
      if (v.paused) v.play().catch(() => {});
      else v.pause();
      return true;
    }
    window.dispatchEvent(new CustomEvent('MAXPLAY_NATIVE_MEDIA_ACTION', { detail: { action: 'toggle' } }));
    return true;
  }
  if (action === 'media_play') {
    if (v) { v.play().catch(() => {}); return true; }
    window.dispatchEvent(new CustomEvent('MAXPLAY_NATIVE_MEDIA_ACTION', { detail: { action: 'play' } }));
    return true;
  }
  if (action === 'media_pause') {
    if (v) { v.pause(); return true; }
    window.dispatchEvent(new CustomEvent('MAXPLAY_NATIVE_MEDIA_ACTION', { detail: { action: 'pause' } }));
    return true;
  }
  if (action === 'fast_forward' && v) {
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : v.currentTime + 10;
    v.currentTime = Math.min(dur, v.currentTime + 10);
    return true;
  }
  if (action === 'rewind' && v) {
    v.currentTime = Math.max(0, v.currentTime - 10);
    return true;
  }
  if (action === 'next') {
    window.dispatchEvent(new CustomEvent('MAXPLAY_NATIVE_MEDIA_ACTION', { detail: { action: 'next' } }));
    return true;
  }
  if (action === 'prev') {
    window.dispatchEvent(new CustomEvent('MAXPLAY_NATIVE_MEDIA_ACTION', { detail: { action: 'prev' } }));
    return true;
  }
  return false;
}

function handleTvAction(action: string) {
  document.documentElement.classList.add('tv-nav-active');
  if (handleMediaShortcut(action)) return;

  if (action === 'select') {
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && active !== document.documentElement) {
      active.click();
    } else if (isFullscreenVideoActive()) {
      handleMediaShortcut('play_pause');
    } else {
      const focusables = getFocusableElements();
      focusables[0]?.focus();
    }
    return;
  }

  if (action === 'up' || action === 'down' || action === 'left' || action === 'right') {
    const active = document.activeElement as HTMLElement | null;
    // In fullscreen video with no control currently focused, Left/Right seeks +-10s cleanly!
    if (
      isFullscreenVideoActive() &&
      (!active || active === document.body || active === document.documentElement || active.tagName === 'VIDEO')
    ) {
      if (action === 'left') { handleMediaShortcut('rewind'); return; }
      if (action === 'right') { handleMediaShortcut('fast_forward'); return; }
    }
    moveSpatialFocus(action);
  }
}

export function initTvAndPcNavigation(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  (window as any).__onMaxPlayTvKey = handleTvAction;

  // Remove focus highlight cleanly when user switches back to touch/mouse
  window.addEventListener(
    'pointerdown',
    () => {
      document.documentElement.classList.remove('tv-nav-active');
    },
    { passive: true }
  );

  window.addEventListener('keydown', (e: KeyboardEvent) => {
    const editable = isEditableElement(document.activeElement);
    if (editable) {
      if (e.key === 'Escape') {
        (document.activeElement as HTMLElement)?.blur();
      }
      return;
    }

    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault();
        handleTvAction('up');
        break;
      case 'ArrowDown':
        e.preventDefault();
        handleTvAction('down');
        break;
      case 'ArrowLeft':
        e.preventDefault();
        handleTvAction('left');
        break;
      case 'ArrowRight':
        e.preventDefault();
        handleTvAction('right');
        break;
      case 'Enter':
        if (document.activeElement && document.activeElement !== document.body) {
          e.preventDefault();
          (document.activeElement as HTMLElement).click();
        }
        break;
      case ' ':
      case 'k':
      case 'K':
      case 'MediaPlayPause':
        e.preventDefault();
        handleMediaShortcut('play_pause');
        break;
      case 'j':
      case 'J':
      case 'MediaRewind':
        e.preventDefault();
        handleMediaShortcut('rewind');
        break;
      case 'l':
      case 'L':
      case 'MediaFastForward':
        e.preventDefault();
        handleMediaShortcut('fast_forward');
        break;
      case 'MediaTrackNext':
        e.preventDefault();
        handleMediaShortcut('next');
        break;
      case 'MediaTrackPrevious':
        e.preventDefault();
        handleMediaShortcut('prev');
        break;
      case 'm':
      case 'M': {
        const v = getActiveVideoElement();
        if (v) {
          v.muted = !v.muted;
        }
        break;
      }
      case 'f':
      case 'F': {
        const v = getActiveVideoElement();
        if (v) {
          if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
          } else {
            const box = v.closest('.group') || v.parentElement || v;
            (box as HTMLElement).requestFullscreen?.().catch(() => {});
          }
        }
        break;
      }
      case 'Escape':
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else if (typeof (window as any).__handleMaxPlayHardwareBack === 'function') {
          (window as any).__handleMaxPlayHardwareBack();
        }
        break;
    }
  });
}
