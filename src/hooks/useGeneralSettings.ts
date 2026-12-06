import { useState, useEffect, useCallback } from 'react';
import { ContentVault } from '../services/contentVault';
import { subscribeToAnnouncements } from '../services/contentService';

export const DEFAULT_INSTALLED_APK_VERSION = 'v2.6.0';

export function formatVersionTag(ver?: string): string {
  if (!ver || typeof ver !== 'string') return DEFAULT_INSTALLED_APK_VERSION;
  const trimmed = ver.trim();
  if (!trimmed) return DEFAULT_INSTALLED_APK_VERSION;
  return /^v/i.test(trimmed) ? `v${trimmed.slice(1)}` : `v${trimmed}`;
}

export function cleanVersionDigits(ver?: string): string {
  if (!ver || typeof ver !== 'string') return '';
  const match = ver.trim().match(/(\d+(?:\.\d+)*)/);
  return match ? match[1] : '';
}

export function isVersionNewer(remoteVersion?: string, localVersion: string = DEFAULT_INSTALLED_APK_VERSION): boolean {
  const cleanRemote = cleanVersionDigits(remoteVersion);
  const cleanLocal = cleanVersionDigits(localVersion);
  if (!cleanRemote || !cleanLocal || cleanRemote === cleanLocal) return false;

  const rParts = cleanRemote.split('.').map((n) => parseInt(n, 10) || 0);
  const lParts = cleanLocal.split('.').map((n) => parseInt(n, 10) || 0);
  const maxLen = Math.max(rParts.length, lParts.length);

  for (let i = 0; i < maxLen; i++) {
    const r = rParts[i] || 0;
    const l = lParts[i] || 0;
    if (r > l) return true;
    if (r < l) return false;
  }
  return false;
}

/**
 * Returns true if the message is an Admin APK/App Update announcement whose target version
 * is already installed (i.e. targetVersion <= currentVersion).
 * Used to hide already-installed update messages from the user's Inbox and unread badges.
 */
export function isUpdateMessageAlreadyInstalled(
  msg: any,
  currentVersion: string = DEFAULT_INSTALLED_APK_VERSION
): boolean {
  const detectedVer = extractVersionFromAdminMessage(msg);
  if (!detectedVer) return false;
  return !isVersionNewer(detectedVer, currentVersion);
}

/**
 * Extracts a version string from an Admin Announcement / Message if it represents an App/APK update.
 * Supports:
 * - Explicit fields: `apkVersion`, `appVersion`, `version`, `latestVersion`, `updateVersion`
 * - `v2.6.0`, `v2.6`, `v3.0` anywhere in title or body
 * - `Update 2.6.0`, `Version 2.6`, `APK 2.6.0`, `MaxPlay 2.6` in title or body
 */
export function extractVersionFromAdminMessage(msg: any): string {
  if (!msg || typeof msg !== 'object') return '';

  const explicit =
    msg.apkVersion ||
    msg.updateVersion ||
    msg.latestVersion ||
    msg.appVersion ||
    msg.version ||
    '';
  if (explicit && cleanVersionDigits(String(explicit))) {
    return cleanVersionDigits(String(explicit));
  }

  const title = String(msg.title || '').trim();
  const body = String(msg.body || '').trim();
  const combined = `${title}\n${body}`;
  const msgType = String(msg.type || '').toLowerCase();

  const candidateVersions: string[] = [];

  // Pattern 1: Explicit 'v' prefix followed by major.minor(.patch), e.g., v2.6.0, v2.6, v3.0
  const vPrefixRegex = /\bv\s*(\d+\.\d+(?:\.\d+){0,2})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = vPrefixRegex.exec(combined)) !== null) {
    if (m[1]) candidateVersions.push(m[1]);
  }

  // Pattern 2: Keyword (update, apk, version, upgrade, build, release, maxplay, force) followed by version
  const keywordVerRegex =
    /\b(?:update|apk|version|ver|upgrade|build|release|maxplay|force\s+update)\s*(?:to|is|available|now|v|:|-|#)?\s*v?(\d+(?:\.\d+){1,3})\b/gi;
  while ((m = keywordVerRegex.exec(combined)) !== null) {
    if (m[1]) candidateVersions.push(m[1]);
  }

  // Pattern 3: Version followed by keyword (e.g., "2.6.0 APK" or "2.6.0 Update")
  const verBeforeKeywordRegex =
    /\bv?(\d+\.\d+(?:\.\d+){0,2})\s*(?:apk|update|version|release|build)\b/gi;
  while ((m = verBeforeKeywordRegex.exec(combined)) !== null) {
    if (m[1]) candidateVersions.push(m[1]);
  }

  // Pattern 4: If message type or title clearly indicates an app/system update, match any X.Y.Z or X.Y
  const isUpdateContext =
    msgType.includes('update') ||
    msgType.includes('apk') ||
    /\b(apk|update|version|upgrade|new\s+release|force\s+update)\b/i.test(combined);
  if (isUpdateContext && candidateVersions.length === 0) {
    const genericSemver = /\b(\d+\.\d+(?:\.\d+){0,2})\b/g;
    while ((m = genericSemver.exec(combined)) !== null) {
      if (m[1]) candidateVersions.push(m[1]);
    }
  }

  if (candidateVersions.length === 0) return '';

  // Pick the highest version mentioned in this message
  let highest = candidateVersions[0];
  for (let i = 1; i < candidateVersions.length; i++) {
    if (isVersionNewer(candidateVersions[i], highest)) {
      highest = candidateVersions[i];
    }
  }
  return highest;
}

export function isAdminMessageForceUpdate(msg: any): boolean {
  if (!msg || typeof msg !== 'object') return false;
  if (msg.forceUpdate === true || msg.isForceUpdate === true || msg.disableOldVersions === true) {
    return true;
  }
  const msgType = String(msg.type || '').toLowerCase();
  if (msgType.includes('force')) return true;

  const combined = `${msg.title || ''} ${msg.body || ''}`.toLowerCase();
  if (
    combined.includes('force update') ||
    combined.includes('force-update') ||
    combined.includes('mandatory update') ||
    combined.includes('compulsory update') ||
    combined.includes('required update') ||
    combined.includes('[force]')
  ) {
    return true;
  }

  if (msg.priority === 'urgent' && /\b(apk|update|version|upgrade)\b/i.test(combined)) {
    return true;
  }

  return false;
}

export function extractApkUrlFromMessage(msg: any, fallbackUrl: string = ''): string {
  if (!msg || typeof msg !== 'object') return fallbackUrl;
  const direct =
    msg.actionUrl ||
    msg.apkUrl ||
    msg.apkDownloadUrl ||
    msg.downloadUrl ||
    msg.updateUrl ||
    msg.link ||
    '';
  if (direct && typeof direct === 'string' && direct.trim()) {
    return direct.trim();
  }
  const body = String(msg.body || '');
  const urlMatch = body.match(/https?:\/\/[^\s"'<>]+/i);
  if (urlMatch && urlMatch[0]) {
    return urlMatch[0].trim();
  }
  return fallbackUrl;
}

export interface AdminUpdateMessageInfo {
  id: string;
  version: string;
  formattedVersion: string;
  title: string;
  body: string;
  downloadUrl: string;
  bannerUrl: string;
  isForceUpdate: boolean;
  date: string;
  senderName: string;
  senderHandle: string;
  senderAvatar?: string;
}

interface SingletonSettingsState {
  maintenanceMode: boolean;
  appName: string;
  customLogoUrl: string;
  installedAppVersion: string;
  generalDownloadUrl: string;
  shareDownloadUrlState: string;
  officialWebsiteUrlState: string;
  settingsLatestVersion: string;
  settingsForceUpdate: boolean;
  settingsMinRequiredVersion: string;
  settingsReleaseNotes: string;
  settingsUpdateActive: boolean;
  settingsRedBlinkEnabled: boolean;
  withdrawnVersions: string[];
  announcements: any[];
  legalDoc: Record<string, any> | null;
  lastCheckedAt: number;
  initialized: boolean;
}

const settingsStore: SingletonSettingsState = {
  maintenanceMode: false,
  appName: 'MaxPlay',
  customLogoUrl: '',
  installedAppVersion: DEFAULT_INSTALLED_APK_VERSION,
  generalDownloadUrl: '',
  shareDownloadUrlState: '',
  officialWebsiteUrlState: 'https://maxplay.app',
  settingsLatestVersion: '',
  settingsForceUpdate: false,
  settingsMinRequiredVersion: '',
  settingsReleaseNotes: '',
  settingsUpdateActive: true,
  settingsRedBlinkEnabled: true,
  withdrawnVersions: [],
  announcements: [],
  legalDoc: null,
  lastCheckedAt: Date.now(),
  initialized: false,
};

const settingsListeners = new Set<() => void>();

function notifySettingsListeners() {
  settingsListeners.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
}

function applyUpdateConfigToStore(data: Record<string, any> | null, isDedicatedUpdateDoc: boolean) {
  if (!data || typeof data !== 'object') return;
  if (data.updateActive !== undefined) {
    settingsStore.settingsUpdateActive = Boolean(data.updateActive);
  }
  if (data.redBlinkEnabled !== undefined) {
    settingsStore.settingsRedBlinkEnabled = Boolean(data.redBlinkEnabled);
  }
  if (Array.isArray(data.withdrawnVersions)) {
    settingsStore.withdrawnVersions = data.withdrawnVersions
      .map((v: any) => cleanVersionDigits(String(v)))
      .filter(Boolean);
  }

  const dedicatedVer =
    data.apkVersion ||
    data.latestVersion ||
    data.updateVersion ||
    (isDedicatedUpdateDoc ? data.appVersion || data.version : '') ||
    '';
  if (dedicatedVer !== undefined && (dedicatedVer || isDedicatedUpdateDoc)) {
    settingsStore.settingsLatestVersion = String(dedicatedVer || '').trim();
  }

  const link =
    data.apkUrl ??
    data.apkDownloadUrl ??
    data.apkLink ??
    data.updateUrl ??
    data.downloadUrl;
  if (link !== undefined) {
    settingsStore.generalDownloadUrl = String(link || '').trim();
  }

  if (
    data.forceUpdate !== undefined ||
    data.isForceUpdate !== undefined ||
    data.disableOldVersions !== undefined
  ) {
    settingsStore.settingsForceUpdate = Boolean(
      data.forceUpdate || data.isForceUpdate || data.disableOldVersions
    );
  }

  const minVer = data.minRequiredVersion ?? data.minVersion;
  if (minVer !== undefined) {
    settingsStore.settingsMinRequiredVersion = String(minVer || '').trim();
  }

  const notes =
    data.updateNotes ??
    data.releaseNotes ??
    data.updateMessage ??
    data.apkDescription;
  if (notes !== undefined) {
    settingsStore.settingsReleaseNotes = String(notes || '').trim();
  }
}

function ensureSettingsSingleton() {
  if (settingsStore.initialized || typeof window === 'undefined') return;
  settingsStore.initialized = true;

  ContentVault.initialize().catch(() => {});

  ContentVault.subscribeConfig<Record<string, any> | null>('general', null, (data) => {
    if (data && typeof data === 'object') {
      settingsStore.maintenanceMode = Boolean(data.maintenanceMode);
      if (data.appName) settingsStore.appName = data.appName;
      if (data.customLogoUrl !== undefined) {
        settingsStore.customLogoUrl = data.customLogoUrl || '';
      }
      if (data.appVersion) {
        settingsStore.installedAppVersion = formatVersionTag(String(data.appVersion));
      }
      const shareLink =
        data.shareDownloadUrl || data.downloadUrl || data.apkDownloadUrl || data.apkUrl || '';
      if (shareLink) {
        settingsStore.shareDownloadUrlState = String(shareLink).trim();
      }
      const webLink = data.officialWebsiteUrl || data.websiteUrl || '';
      if (webLink && String(webLink).trim()) {
        settingsStore.officialWebsiteUrlState = String(webLink).trim();
      }
      applyUpdateConfigToStore(data, false);
      notifySettingsListeners();
    }
  });

  ContentVault.subscribeConfig<Record<string, any> | null>('update', null, (data) => {
    if (data && typeof data === 'object') {
      applyUpdateConfigToStore(data, true);
      notifySettingsListeners();
    }
  });

  ContentVault.subscribeConfig<Record<string, any> | null>('legal', null, (data) => {
    if (data && typeof data === 'object') {
      settingsStore.legalDoc = data;
      if (data.customLogoUrl && !settingsStore.customLogoUrl) {
        settingsStore.customLogoUrl = data.customLogoUrl;
      }
      notifySettingsListeners();
    }
  });

  subscribeToAnnouncements(undefined, (msgs) => {
    settingsStore.announcements = Array.isArray(msgs) ? msgs : [];
    notifySettingsListeners();
  });
}

export function useGeneralSettings() {
  ensureSettingsSingleton();
  const [, setTick] = useState(0);

  useEffect(() => {
    const cb = () => setTick((t) => t + 1);
    settingsListeners.add(cb);
    return () => {
      settingsListeners.delete(cb);
    };
  }, []);

  // Manual trigger uses 1-read Vault delta manifest sync instead of scanning multiple collections!
  const triggerManualUpdateCheck = useCallback(async () => {
    try {
      await ContentVault.syncWithCloudManifest({ force: true });
      const genData = ContentVault.getConfig<Record<string, any> | null>('general', null);
      if (genData) applyUpdateConfigToStore(genData, false);
      const updData = ContentVault.getConfig<Record<string, any> | null>('update', null);
      if (updData) applyUpdateConfigToStore(updData, true);
      settingsStore.lastCheckedAt = Date.now();
      notifySettingsListeners();
    } catch {}

    const currentCleanVer = cleanVersionDigits(settingsStore.installedAppVersion) || '2.6.0';
    const settingsVer = settingsStore.settingsLatestVersion;
    const hasSettingsNew =
      settingsStore.settingsUpdateActive &&
      Boolean(settingsVer) &&
      !settingsStore.withdrawnVersions.includes(cleanVersionDigits(settingsVer)) &&
      isVersionNewer(settingsVer, settingsStore.installedAppVersion);

    let msgNewVer = '';
    if (settingsStore.settingsUpdateActive && settingsStore.announcements.length > 0) {
      for (const msg of settingsStore.announcements) {
        if (msg.isWithdrawn === true || msg.updateActive === false || msg.recalled === true) continue;
        const mv = extractVersionFromAdminMessage(msg);
        if (
          mv &&
          !settingsStore.withdrawnVersions.includes(cleanVersionDigits(mv)) &&
          isVersionNewer(mv, settingsStore.installedAppVersion)
        ) {
          if (!msgNewVer || isVersionNewer(mv, msgNewVer)) msgNewVer = mv;
        }
      }
    }

    const computedHasUpdate = hasSettingsNew || Boolean(msgNewVer);
    const computedLatestVer = hasSettingsNew
      ? msgNewVer && isVersionNewer(msgNewVer, settingsVer)
        ? cleanVersionDigits(msgNewVer)
        : cleanVersionDigits(settingsVer)
      : cleanVersionDigits(msgNewVer) || currentCleanVer;

    return {
      hasUpdate: computedHasUpdate,
      latestVer: computedLatestVer,
      currentVer: currentCleanVer,
    };
  }, []);

  const {
    maintenanceMode,
    appName,
    customLogoUrl,
    installedAppVersion,
    generalDownloadUrl,
    shareDownloadUrlState,
    officialWebsiteUrlState,
    settingsLatestVersion,
    settingsForceUpdate,
    settingsMinRequiredVersion,
    settingsReleaseNotes,
    settingsUpdateActive,
    settingsRedBlinkEnabled,
    withdrawnVersions,
    announcements,
    legalDoc,
    lastCheckedAt,
  } = settingsStore;

  // Evaluate Admin Messages (newest-first) against the version in Me -> Settings -> Check Update (`installedAppVersion`)
  let matchedAdminUpdateMsg: AdminUpdateMessageInfo | null = null;
  if (settingsUpdateActive && announcements.length > 0) {
    const sorted = [...announcements].sort((a, b) => {
      const tA = new Date(a.createdAt || a.date || 0).getTime() || 0;
      const tB = new Date(b.createdAt || b.date || 0).getTime() || 0;
      return tB - tA;
    });

    for (const msg of sorted) {
      if (msg.isWithdrawn === true || msg.updateActive === false || msg.recalled === true) {
        continue;
      }
      const msgVer = extractVersionFromAdminMessage(msg);
      if (msgVer && withdrawnVersions.includes(cleanVersionDigits(msgVer))) {
        continue;
      }
      if (msgVer && isVersionNewer(msgVer, installedAppVersion)) {
        if (!matchedAdminUpdateMsg || isVersionNewer(msgVer, matchedAdminUpdateMsg.version)) {
          const attachedImg =
            msg.bannerUrl ||
            msg.imageUrl ||
            msg.image ||
            msg.attachedContent?.backdropUrl ||
            msg.attachedContent?.posterUrl ||
            '';
          matchedAdminUpdateMsg = {
            id: msg.id || `upd_${msgVer}`,
            version: msgVer,
            formattedVersion: formatVersionTag(msgVer),
            title: msg.title || `MaxPlay APK Update ${formatVersionTag(msgVer)}`,
            body:
              msg.body ||
              `A new official version (${formatVersionTag(msgVer)}) of MaxPlay is now available from Admin. Please update your APK for the latest features and stability improvements.`,
            downloadUrl: extractApkUrlFromMessage(msg, generalDownloadUrl),
            bannerUrl: attachedImg,
            isForceUpdate: isAdminMessageForceUpdate(msg),
            date: msg.date || (msg.createdAt ? new Date(msg.createdAt).toLocaleDateString() : 'Latest Release'),
            senderName: msg.sender?.name || 'MaxPlay Official',
            senderHandle: msg.sender?.handle || '@MaxPlayAdmin',
            senderAvatar: msg.sender?.avatar || '',
          };
        }
      }
    }
  }

  // Combine with dedicated settings/update if higher than installedAppVersion AND updateActive is true
  const hasSettingsNewer =
    settingsUpdateActive &&
    !withdrawnVersions.includes(cleanVersionDigits(settingsLatestVersion)) &&
    isVersionNewer(settingsLatestVersion, installedAppVersion);
  const hasMessageNewer = settingsUpdateActive && Boolean(matchedAdminUpdateMsg);
  const hasApkUpdate = settingsUpdateActive && (hasMessageNewer || hasSettingsNewer);
  const isRedBlinkActive = hasApkUpdate && settingsRedBlinkEnabled;

  let latestApkVersion = '';
  if (matchedAdminUpdateMsg && hasSettingsNewer) {
    latestApkVersion = isVersionNewer(settingsLatestVersion, matchedAdminUpdateMsg.version)
      ? cleanVersionDigits(settingsLatestVersion)
      : matchedAdminUpdateMsg.version;
  } else if (matchedAdminUpdateMsg) {
    latestApkVersion = matchedAdminUpdateMsg.version;
  } else if (hasSettingsNewer) {
    latestApkVersion = cleanVersionDigits(settingsLatestVersion);
  }

  const apkDownloadUrl =
    matchedAdminUpdateMsg?.downloadUrl || generalDownloadUrl || '';

  const updateReleaseNotes =
    matchedAdminUpdateMsg?.body ||
    settingsReleaseNotes ||
    '';

  const updateTitle =
    matchedAdminUpdateMsg?.title ||
    (latestApkVersion ? `MaxPlay Update v${latestApkVersion} Available` : 'App Update Status');

  const updateBannerUrl = matchedAdminUpdateMsg?.bannerUrl || '';

  const isForceUpdateRequired =
    settingsUpdateActive &&
    ((hasMessageNewer && Boolean(matchedAdminUpdateMsg?.isForceUpdate)) ||
      (hasApkUpdate && settingsForceUpdate) ||
      (Boolean(settingsMinRequiredVersion) && isVersionNewer(settingsMinRequiredVersion, installedAppVersion)));

  return {
    maintenanceMode,
    appName,
    customLogoUrl,
    currentApkVersion: cleanVersionDigits(installedAppVersion) || '2.6.0',
    formattedCurrentVersion: formatVersionTag(installedAppVersion),
    latestApkVersion,
    formattedLatestVersion: latestApkVersion ? formatVersionTag(latestApkVersion) : formatVersionTag(installedAppVersion),
    apkDownloadUrl,
    shareDownloadUrl: shareDownloadUrlState || generalDownloadUrl || apkDownloadUrl || '',
    officialWebsiteUrl: officialWebsiteUrlState || 'https://maxplay.app',
    hasApkUpdate,
    isRedBlinkActive,
    redBlinkEnabled: settingsRedBlinkEnabled,
    updateActive: settingsUpdateActive,
    forceUpdate: isForceUpdateRequired,
    updateTitle,
    updateReleaseNotes,
    updateBannerUrl,
    adminUpdateMessage: matchedAdminUpdateMsg,
    announcements,
    legalDoc,
    lastCheckedAt,
    triggerManualUpdateCheck,
  };
}
