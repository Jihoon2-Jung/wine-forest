import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_NAME, APP_VERSION, formatAppVersionLabel } from '@/config/appInfo';
import { SettingsPage } from '@/pages/SettingsPage';
import * as nativeBridge from '@/services/native/nativeBridge';
import { createDemoDatabase } from '@/services/storage/defaultTemplates';
import { useWineStore } from '@/store/useWineStore';

const ROOT = process.cwd();

const VERSION_DOCS = [
  'docs/SPEC_1_UI_ARCH.md',
  'docs/SPEC_2_DATA_EXEC.md',
  'docs/IMPLEMENTATION_PLAN.md',
  'docs/SPEC_MOBILE_IOS.md',
  'docs/MOBILE_IMPLEMENTATION_PLAN.md',
  'docs/GUIDE_WIN_ANDROID.md',
];

describe('App Version SSOT & Settings Footer', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps package.json, Vite define, Android, iOS, and core docs in sync', () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf-8')) as {
      version: string;
    };
    const version = pkg.version;
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(APP_VERSION).toBe(version);
    expect(formatAppVersionLabel()).toBe(`${APP_NAME} v${version}`);

    const gradle = readFileSync(path.join(ROOT, 'android/app/build.gradle'), 'utf-8');
    const androidName = gradle.match(/versionName\s+"([^"]+)"/)?.[1];
    const androidCode = gradle.match(/versionCode\s+(\d+)/)?.[1];
    expect(androidName).toBe(version);
    expect(Number(androidCode)).toBeGreaterThanOrEqual(1);

    const pbx = readFileSync(
      path.join(ROOT, 'ios/App/App.xcodeproj/project.pbxproj'),
      'utf-8',
    );
    const iosMarketing = [...pbx.matchAll(/MARKETING_VERSION\s*=\s*([^;\s]+);/g)].map((m) => m[1]);
    const iosBuilds = [...pbx.matchAll(/CURRENT_PROJECT_VERSION\s*=\s*(\d+);/g)].map((m) => m[1]);
    expect(iosMarketing.length).toBeGreaterThanOrEqual(2);
    expect(iosMarketing.every((v) => v === version)).toBe(true);
    expect(iosBuilds.length).toBeGreaterThanOrEqual(2);
    expect(iosBuilds.every((b) => b === androidCode)).toBe(true);

    for (const relPath of VERSION_DOCS) {
      const content = readFileSync(path.join(ROOT, relPath), 'utf-8');
      const match = content.match(/\*\*현재 앱 버전:\*\*\s*`v(\d+\.\d+\.\d+)`/);
      expect(match?.[1], `version marker mismatch in ${relPath}`).toBe(version);
    }
  });

  it('renders subtle version footer in SettingsPage and copies build info on tap', async () => {
    const copySpy = vi.spyOn(nativeBridge, 'copyTextToClipboard').mockResolvedValue(true);
    const fetchBackupsSpy = vi.fn(async () => undefined);
    const showToastSpy = vi.fn();
    const origFetchBackups = useWineStore.getState().fetchBackups;
    const origShowToast = useWineStore.getState().showToast;

    useWineStore.setState({
      db: createDemoDatabase(),
      storageMode: 'local_test',
      backups: [],
      isLoadingBackups: false,
      fetchBackups: fetchBackupsSpy,
      showToast: showToastSpy,
    });

    try {
      render(<SettingsPage />);

      const versionLabel = formatAppVersionLabel();
      const versionBtn = screen.getByRole('button', {
        name: `앱 버전 ${versionLabel} 복사`,
      });
      expect(versionBtn).toHaveTextContent(versionLabel);
      expect(versionBtn.closest('footer')).not.toBeNull();

      fireEvent.click(versionBtn);
      await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(1));
      expect(copySpy).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`^Wine Forest v${APP_VERSION.replace(/\./g, '\\.')} \\(.*Web\\)$`)),
      );
      expect(showToastSpy).toHaveBeenCalledWith(
        expect.stringContaining(`버전 정보를 복사했습니다: ${versionLabel}`),
        'info',
      );
      await waitFor(() => expect(fetchBackupsSpy).toHaveBeenCalled());
    } finally {
      useWineStore.setState({
        fetchBackups: origFetchBackups,
        showToast: origShowToast,
      });
    }
  });
});
