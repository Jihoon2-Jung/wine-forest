import { Capacitor } from '@capacitor/core';

const rawVersion =
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim()
    ? __APP_VERSION__.trim()
    : '0.0.0';

const rawCommit = typeof __APP_COMMIT__ === 'string' ? __APP_COMMIT__.trim() : '';

export const APP_NAME = 'Wine Forest';
export const APP_VERSION = rawVersion;
export const APP_COMMIT = rawCommit;

export function getRuntimePlatformLabel(): 'iOS' | 'Android' | 'Web' {
  if (Capacitor.isNativePlatform()) {
    const platform = Capacitor.getPlatform();
    if (platform === 'ios') return 'iOS';
    if (platform === 'android') return 'Android';
  }
  return 'Web';
}

export function formatAppVersionLabel(): string {
  return `${APP_NAME} v${APP_VERSION}`;
}

export function formatAppVersionCopyText(): string {
  const meta = [APP_COMMIT || null, getRuntimePlatformLabel()].filter(Boolean).join(' · ');
  return `${formatAppVersionLabel()} (${meta})`;
}
