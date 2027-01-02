import {
  CalendarRange,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudDownload,
  Download,
  ExternalLink,
  FileSpreadsheet,
  HardDrive,
  History,
  Images,
  KeyRound,
  MapPin,
  RefreshCw,
  RotateCcw,
  Save,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  UploadCloud,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  parseApprovedLabelsBundle,
  parseWineDatabase,
  type ApprovedLabelsBundle,
} from '@/types/validation';
import {
  buildWineLabelGroupKey,
  resolveDefaultIntakeLocationId,
} from '@/services/domain/wineHelpers';
import { formatAppVersionCopyText, formatAppVersionLabel } from '@/config/appInfo';
import { isGoogleAuthConfigured, isNativeAuth, isTokenValid } from '@/services/auth/googleAuth';
import { copyTextToClipboard } from '@/services/native/nativeBridge';
import { useWineStore } from '@/store/useWineStore';
import { BottomSheet } from '@/components/common/BottomSheet';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { AiRecommendationSettingsCard } from '@/components/settings/AiRecommendationSettingsCard';

export function SettingsPage() {
  const db = useWineStore((s) => s.db);
  const storageMode = useWineStore((s) => s.storageMode);
  const syncStatus = useWineStore((s) => s.syncStatus);
  const googleConnected = useWineStore((s) => s.googleConnected);
  const authRevision = useWineStore((s) => s.authRevision);
  const authUserEmail = useWineStore((s) => s.authUserEmail);
  const lastSyncedModifiedTime = useWineStore((s) => s.lastSyncedModifiedTime);
  const hasUnsyncedChanges = useWineStore((s) => s.hasUnsyncedChanges);
  const backups = useWineStore((s) => s.backups);
  const isLoadingBackups = useWineStore((s) => s.isLoadingBackups);
  const bulkLabelProgress = useWineStore((s) => s.bulkLabelProgress);
  const sheetAutoSync = useWineStore((s) => s.sheetAutoSync);
  const sheetSyncing = useWineStore((s) => s.sheetSyncing);
  const sheetWebViewUrl = useWineStore((s) => s.sheetWebViewUrl);
  const sheetLastSyncedAt = useWineStore((s) => s.sheetLastSyncedAt);
  const sheetSyncError = useWineStore((s) => s.sheetSyncError);

  const syncNow = useWineStore((s) => s.syncNow);
  const reauthenticateAndSync = useWineStore((s) => s.reauthenticateAndSync);
  const switchStorageMode = useWineStore((s) => s.switchStorageMode);
  const modeSwitchConflict = useWineStore((s) => s.modeSwitchConflict);
  const resolveModeSwitchConflict = useWineStore((s) => s.resolveModeSwitchConflict);
  const fetchBackups = useWineStore((s) => s.fetchBackups);
  const createManualBackup = useWineStore((s) => s.createManualBackup);
  const restoreFromBackup = useWineStore((s) => s.restoreFromBackup);
  const exportLocalJson = useWineStore((s) => s.exportLocalJson);
  const importJsonDatabase = useWineStore((s) => s.importJsonDatabase);
  const importApprovedLabelsBundle = useWineStore((s) => s.importApprovedLabelsBundle);
  const updateDefaultIntakeLocation = useWineStore((s) => s.updateDefaultIntakeLocation);
  const updateTrackingSinceDate = useWineStore((s) => s.updateTrackingSinceDate);
  const autoFillMissingDrinkingWindows = useWineStore((s) => s.autoFillMissingDrinkingWindows);
  const setSheetAutoSync = useWineStore((s) => s.setSheetAutoSync);
  const syncInStockSheetNow = useWineStore((s) => s.syncInStockSheetNow);
  const disconnectAndResetLocal = useWineStore((s) => s.disconnectAndResetLocal);
  const showToast = useWineStore((s) => s.showToast);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const labelsBundleInputRef = useRef<HTMLInputElement>(null);
  const sortedLocations = useMemo(
    () => (db ? [...db.locations].sort((a, b) => a.sortOrder - b.sortOrder) : []),
    [db],
  );
  const effectiveDefaultLocationId = useMemo(
    () => resolveDefaultIntakeLocationId(sortedLocations, db?.metadata.defaultIntakeLocationId),
    [sortedLocations, db?.metadata.defaultIntakeLocationId],
  );
  const [selectedDefaultLocationId, setSelectedDefaultLocationId] = useState(
    effectiveDefaultLocationId,
  );
  const [defaultLocationExpanded, setDefaultLocationExpanded] = useState(false);
  const [backupExpanded, setBackupExpanded] = useState(false);
  const [jsonExpanded, setJsonExpanded] = useState(false);
  const [drinkingWindowExpanded, setDrinkingWindowExpanded] = useState(false);
  const [sheetSyncExpanded, setSheetSyncExpanded] = useState(false);
  const [trackingDate, setTrackingDate] = useState(db?.metadata.trackingSinceDate ?? '2023-02-18');
  const [trackingDateExpanded, setTrackingDateExpanded] = useState(false);
  const [recalcAll, setRecalcAll] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [pendingLabelImport, setPendingLabelImport] = useState<{
    bundle: ApprovedLabelsBundle;
    overlapCount: number;
  } | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone?: 'primary' | 'danger';
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const dbTrackingSinceDate = db?.metadata.trackingSinceDate;
  useEffect(() => {
    if (dbTrackingSinceDate) {
      setTrackingDate(dbTrackingSinceDate);
    }
  }, [dbTrackingSinceDate]);

  useEffect(() => {
    setSelectedDefaultLocationId(effectiveDefaultLocationId);
  }, [effectiveDefaultLocationId]);

  useEffect(() => {
    void fetchBackups();
  }, [fetchBackups, storageMode, authRevision]);

  if (!db) return null;

  const clientIdReady = isGoogleAuthConfigured();
  const nativeMode = isNativeAuth();
  const tokenActive = isTokenValid();
  const nativeAutoRefreshReady =
    nativeMode && syncStatus !== 'auth_required' && (tokenActive || googleConnected);
  const missingDrinkingWindowCount = db.wines.filter(
    (w) => w.drinkingWindowStart == null && w.drinkingWindowEnd == null,
  ).length;
  const isTrackingDateValid = /^\d{4}-\d{2}-\d{2}$/.test(trackingDate);

  const runAction = async (fn: () => Promise<void>) => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      await fn();
    } finally {
      setActionBusy(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const validated = parseWineDatabase(parsed);
      setConfirmDialog({
        title: '데이터 가져오기',
        message: `선택한 '${file.name}' (와인 ${validated.wines.length}종 · 병 ${validated.bottles.length}개)로 현재 데이터를 덮어쓸까요?`,
        confirmLabel: '덮어쓰기',
        tone: 'danger',
        onConfirm: async () => {
          await importJsonDatabase(validated);
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '올바른 백업 파일 형식이 아닙니다.';
      showToast(`가져오기 실패: ${msg}`, 'error');
    }
  };

  const handleImportLabelsBundle = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const bundle = parseApprovedLabelsBundle(parsed);

      // 이미 라벨이 등록된 와인이 포함되어 있는지 사전 확인
      const wineById = new Map(db.wines.map((w) => [w.id, w]));
      const hasLabelByGroup = new Set(
        db.wines.filter((w) => Boolean(w.labelImageFileId)).map((w) => buildWineLabelGroupKey(w)),
      );
      let existingOverlapCount = 0;
      for (const item of bundle.items) {
        const ids = item.wineIds && item.wineIds.length > 0 ? item.wineIds : [item.wineId];
        const matchedExisting = ids.some((id) => {
          const w = wineById.get(id);
          return Boolean(w && (w.labelImageFileId || hasLabelByGroup.has(buildWineLabelGroupKey(w))));
        });
        const matchedByName =
          !matchedExisting &&
          Boolean(
            item.wineName &&
              item.color &&
              hasLabelByGroup.has(buildWineLabelGroupKey({ name: item.wineName, color: item.color })),
          );
        if (matchedExisting || matchedByName) {
          existingOverlapCount += 1;
        }
      }

      if (existingOverlapCount > 0) {
        setPendingLabelImport({ bundle, overlapCount: existingOverlapCount });
        return;
      }

      await importApprovedLabelsBundle(bundle, { overwriteExisting: false });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '유효하지 않은 라벨 묶음 형식입니다.';
      showToast(`라벨 일괄 등록 실패: ${msg}`, 'error');
    }
  };

  const handleConfirmLabelImport = async (choice: 'skip_existing' | 'overwrite_all' | 'cancel') => {
    const pending = pendingLabelImport;
    setPendingLabelImport(null);
    if (!pending || choice === 'cancel') return;
    await importApprovedLabelsBundle(pending.bundle, {
      overwriteExisting: choice === 'overwrite_all',
    });
  };

  const handleRestore = (fileId: string, name: string) => {
    setConfirmDialog({
      title: '백업 복원',
      message: `'${name}' 시점으로 복원할까요?\n현재 데이터는 자동 백업된 뒤 복원됩니다.`,
      confirmLabel: '복원',
      tone: 'primary',
      onConfirm: async () => {
        await restoreFromBackup(fileId);
      },
    });
  };

  const handleReset = () => {
    setConfirmDialog({
      title: '이 기기 데이터 초기화',
      message:
        '이 기기의 임시 데이터와 연결 상태를 초기화하고 처음 화면으로 돌아갈까요?\n(Google Drive 데이터는 삭제되지 않습니다.)',
      confirmLabel: '초기화',
      tone: 'danger',
      onConfirm: async () => {
        await disconnectAndResetLocal();
      },
    });
  };

  const aiHash = typeof window !== 'undefined' ? window.location.hash : '';
  const aiDefaultOpen = aiHash.includes('section=ai');
  const aiAdvancedDefaultOpen = aiDefaultOpen && aiHash.includes('advanced=1');
  const appVersionLabel = formatAppVersionLabel();

  const handleCopyVersion = async () => {
    const text = formatAppVersionCopyText();
    const ok = await copyTextToClipboard(text);
    if (ok) {
      showToast(`버전 정보를 복사했습니다: ${text}`, 'info');
    } else {
      showToast(text, 'info');
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="px-1 pt-0.5">
        <h2 className="text-lg font-bold tracking-tight text-primary">설정</h2>
        <p className="mt-0.5 text-xs text-secondary">동기화, 소믈리에, 백업 및 셀러 환경 관리</p>
      </div>

      {/* 그룹 1: 계정 · 동기화 */}
      <div className="space-y-2">
        <p className="px-1 text-[11px] font-bold tracking-wide text-secondary">계정 · 동기화</p>

        {/* 1. 저장소 모드 & 동기화 상태 */}
        <section className="space-y-4 rounded-2xl border border-subtle bg-surface p-4 shadow-card sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              {storageMode === 'google_drive' ? (
                <Cloud className="h-5 w-5 shrink-0 text-forest" />
              ) : (
                <Smartphone className="h-5 w-5 shrink-0 text-gold" />
              )}
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-primary">
                  {storageMode === 'google_drive' ? 'Google Drive 동기화' : '로컬 모드'}
                </h3>
                {storageMode === 'google_drive' && authUserEmail && (
                  <p className="truncate text-[11px] font-medium text-forest">{authUserEmail}</p>
                )}
                <p className="text-xs text-secondary tabular-nums">
                  마지막 저장:{' '}
                  {lastSyncedModifiedTime
                    ? new Date(lastSyncedModifiedTime).toLocaleString('ko-KR')
                    : '아직 없음'}
                  {db.metadata.deviceLabel ? ` (${db.metadata.deviceLabel})` : ''}
                  {hasUnsyncedChanges ? ' · 미동기화 변경 있음' : ''}
                </p>
              </div>
            </div>

            <span
              className={`shrink-0 whitespace-nowrap rounded-2xl px-2.5 py-1 text-center text-[11px] font-bold leading-tight ${
                storageMode === 'local_test'
                  ? 'bg-gold/15 text-gold'
                  : tokenActive || nativeAutoRefreshReady
                    ? 'bg-status-ok/15 text-status-ok'
                    : 'bg-elevated text-secondary'
              }`}
            >
              {storageMode === 'local_test' ? (
                '기기 저장'
              ) : nativeAutoRefreshReady ? (
                <>
                  모바일 앱
                  <br />
                  자동 갱신
                </>
              ) : tokenActive ? (
                '연결됨'
              ) : (
                '다시 로그인'
              )}
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            {storageMode === 'google_drive' && (
              <>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void runAction(syncNow)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-forest px-3.5 py-2 text-xs font-bold text-white hover:bg-forest-hover disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>지금 동기화</span>
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void runAction(reauthenticateAndSync)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-bold text-primary hover:border-forest disabled:opacity-50"
                >
                  <KeyRound className="h-3.5 w-3.5 text-forest" />
                  <span>다시 로그인</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() =>
                void runAction(() =>
                  switchStorageMode(storageMode === 'google_drive' ? 'local_test' : 'google_drive'),
                )
              }
              disabled={actionBusy || (storageMode === 'local_test' && !clientIdReady)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-semibold text-secondary hover:text-primary disabled:opacity-45"
            >
              <HardDrive className="h-3.5 w-3.5" />
              <span>
                {storageMode === 'google_drive'
                  ? '로컬 모드로 전환'
                  : clientIdReady
                    ? 'Google Drive로 전환'
                    : 'Google Drive (연결 불가)'}
              </span>
            </button>
          </div>
        </section>
      </div>

      {/* 그룹 2: 셀러 · 소믈리에 */}
      <div className="space-y-2">
        <p className="px-1 text-[11px] font-bold tracking-wide text-secondary">셀러 · 소믈리에</p>

        <div className="divide-y divide-subtle overflow-hidden rounded-2xl border border-subtle bg-surface shadow-card">
          {/* 2. 소믈리에 (기본 접힘) */}
          <AiRecommendationSettingsCard
            embedded
            defaultOpen={aiDefaultOpen}
            defaultOpenAdvanced={aiAdvancedDefaultOpen}
          />

          {/* 3. 기본 보관 위치 (기본 접힘) */}
          <section className="px-4 py-3.5 sm:px-5">
            <button
              type="button"
              onClick={() => setDefaultLocationExpanded((v) => !v)}
              aria-expanded={defaultLocationExpanded}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-primary">
                  <MapPin className="h-4 w-4 text-forest" />
                  <span>기본 보관 위치</span>
                </h3>
                <span className="rounded-full bg-forest/10 px-2 py-0.5 text-[10px] font-bold text-forest">
                  {effectiveDefaultLocationId
                    ? (sortedLocations.find((l) => l.id === effectiveDefaultLocationId)
                        ?.displayName ?? '거실')
                    : '미지정'}
                </span>
              </div>
              {defaultLocationExpanded ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-secondary" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-secondary" />
              )}
            </button>

            {defaultLocationExpanded && (
              <div className="mt-4 space-y-3 border-t border-subtle pt-4">
                <p className="text-xs text-secondary">
                  새 와인을 추가할 때 기본으로 선택되는 위치입니다.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="기본 보관 위치"
                    value={selectedDefaultLocationId}
                    onChange={(e) => setSelectedDefaultLocationId(e.target.value)}
                    className="min-w-[180px] flex-1 rounded-xl border border-subtle bg-elevated px-3 py-2 text-xs font-bold text-primary focus:border-forest focus:outline-none sm:flex-none"
                  >
                    <option value="">미지정</option>
                    {Object.entries(
                      sortedLocations.reduce<Record<string, typeof sortedLocations>>((acc, loc) => {
                        if (!acc[loc.zone]) acc[loc.zone] = [];
                        acc[loc.zone].push(loc);
                        return acc;
                      }, {}),
                    ).map(([zone, locs]) => (
                      <optgroup key={zone} label={zone}>
                        {locs.map((loc) => (
                          <option key={loc.id} value={loc.id}>
                            {loc.displayName}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={actionBusy || selectedDefaultLocationId === effectiveDefaultLocationId}
                    onClick={() =>
                      void runAction(() =>
                        updateDefaultIntakeLocation(
                          selectedDefaultLocationId === '' ? null : selectedDefaultLocationId,
                        ),
                      )
                    }
                    className="rounded-xl bg-forest px-3.5 py-2 text-xs font-bold text-white hover:bg-forest-hover disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    저장
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* 4. 음용 적기 자동 채우기 (기본 접힘) */}
          <section className="px-4 py-3.5 sm:px-5">
            <button
              type="button"
              onClick={() => setDrinkingWindowExpanded((v) => !v)}
              aria-expanded={drinkingWindowExpanded}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-primary">
                  <Sparkles className="h-4 w-4 text-forest" />
                  <span>음용 적기 자동 채우기</span>
                </h3>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                    missingDrinkingWindowCount > 0
                      ? 'bg-forest/10 text-forest'
                      : 'bg-elevated text-secondary'
                  }`}
                >
                  {missingDrinkingWindowCount > 0
                    ? `미입력 ${missingDrinkingWindowCount}종`
                    : '완료'}
                </span>
              </div>
              {drinkingWindowExpanded ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-secondary" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-secondary" />
              )}
            </button>

            {drinkingWindowExpanded && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-subtle pt-4">
                <p className="text-xs text-secondary tabular-nums">
                  적기가 비어 있는 와인({missingDrinkingWindowCount}종)의 추천 시음 기간을 한 번에
                  채웁니다. 직접 입력한 값은 유지됩니다.
                </p>
                <button
                  type="button"
                  disabled={missingDrinkingWindowCount === 0}
                  onClick={() =>
                    setConfirmDialog({
                      title: '음용 적기 자동 채우기',
                      message: `적기가 비어 있는 ${missingDrinkingWindowCount}종 와인의 추천 시음 기간을 한 번에 채울까요?\n(직접 입력한 와인은 유지됩니다.)`,
                      confirmLabel: '자동 채우기',
                      tone: 'primary',
                      onConfirm: async () => {
                        await autoFillMissingDrinkingWindows();
                      },
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-forest px-3.5 py-2 text-xs font-bold text-white hover:bg-forest-hover disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    {missingDrinkingWindowCount > 0
                      ? `미입력 ${missingDrinkingWindowCount}종 채우기`
                      : '완료'}
                  </span>
                </button>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* 그룹 3: 데이터 관리 */}
      <div className="space-y-2">
        <p className="px-1 text-[11px] font-bold tracking-wide text-secondary">데이터 관리</p>

        <div className="divide-y divide-subtle overflow-hidden rounded-2xl border border-subtle bg-surface shadow-card">
          {/* 5. Google 시트 연동 (기본 접힘) */}
          <section className="px-4 py-3.5 sm:px-5">
            <button
              type="button"
              onClick={() => setSheetSyncExpanded((v) => !v)}
              aria-expanded={sheetSyncExpanded}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-primary">
                  <FileSpreadsheet className="h-4 w-4 text-forest" />
                  <span>Google 시트 연동</span>
                </h3>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    sheetSyncing
                      ? 'bg-forest/15 text-forest'
                      : sheetAutoSync
                        ? 'bg-status-ok/15 text-status-ok'
                        : 'bg-elevated text-secondary'
                  }`}
                >
                  {sheetSyncing ? '업데이트 중...' : sheetAutoSync ? '자동' : '수동'}
                </span>
              </div>
              {sheetSyncExpanded ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-secondary" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-secondary" />
              )}
            </button>

            {sheetSyncExpanded && (
              <div className="mt-4 space-y-3 border-t border-subtle pt-4">
                <p className="text-xs leading-relaxed text-secondary">
                  보유 중인 와인 목록을 Google 시트에 자동 정리합니다.
                </p>

                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2.5 text-xs font-semibold text-primary">
                  <div>
                    <span className="block">재고 변경 시 자동 업데이트</span>
                    <span className="mt-0.5 block text-[11px] font-normal text-secondary">
                      와인을 추가·소비·수정하면 시트도 함께 업데이트됩니다.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={sheetAutoSync}
                    onChange={(e) => setSheetAutoSync(e.target.checked)}
                    className="h-4 w-4 shrink-0 rounded accent-forest"
                  />
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={sheetSyncing || storageMode !== 'google_drive'}
                    onClick={() => void syncInStockSheetNow({ silent: false })}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-forest px-3.5 py-2 text-xs font-bold text-white hover:bg-forest-hover disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${sheetSyncing ? 'animate-spin' : ''}`} />
                    <span>{sheetSyncing ? '업데이트 중...' : '지금 업데이트'}</span>
                  </button>

                  {sheetWebViewUrl && (
                    <a
                      href={sheetWebViewUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-bold text-primary hover:border-forest hover:text-forest"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-forest" />
                      <span>시트 열기</span>
                    </a>
                  )}
                </div>

                {storageMode !== 'google_drive' && (
                  <p className="text-[11px] text-secondary">
                    로컬 모드에서는 Google 시트를 연동할 수 없습니다. Google Drive 모드에서 이용해
                    주세요.
                  </p>
                )}
                {sheetLastSyncedAt && (
                  <p className="text-[11px] text-secondary tabular-nums">
                    마지막 업데이트: {new Date(sheetLastSyncedAt).toLocaleString('ko-KR')}
                  </p>
                )}
                {sheetSyncError && (
                  <p className="rounded-xl border border-status-warn/35 bg-status-warn/10 px-3 py-2 text-[11px] font-medium text-primary">
                    최근 업데이트 실패: {sheetSyncError}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* 6. 백업 및 복원 (기본 접힘) */}
          <section className="px-4 py-3.5 sm:px-5">
            <button
              type="button"
              onClick={() => setBackupExpanded((v) => !v)}
              aria-expanded={backupExpanded}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-primary">
                  <History className="h-4 w-4 text-forest" />
                  <span>백업 및 복원</span>
                </h3>
                <span className="rounded-full bg-elevated px-2 py-0.5 text-[10px] font-semibold text-secondary">
                  주간 자동
                </span>
              </div>
              {backupExpanded ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-secondary" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-secondary" />
              )}
            </button>

            {backupExpanded && (
              <div className="mt-4 space-y-3.5 border-t border-subtle pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-secondary tabular-nums">
                    마지막 백업:{' '}
                    {db.metadata.lastBackupAt
                      ? new Date(db.metadata.lastBackupAt).toLocaleString('ko-KR')
                      : '아직 없음'}
                  </p>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void runAction(fetchBackups)}
                      className="rounded-xl border border-subtle bg-elevated px-3 py-2 text-xs font-semibold text-secondary hover:text-primary disabled:opacity-50"
                    >
                      새로고침
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void runAction(createManualBackup)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-forest px-3.5 py-2 text-xs font-bold text-white hover:bg-forest-hover disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>지금 백업</span>
                    </button>
                  </div>
                </div>

                {isLoadingBackups ? (
                  <div className="py-6 text-center text-xs text-secondary">
                    백업 목록을 불러오는 중...
                  </div>
                ) : storageMode === 'google_drive' && !tokenActive && !nativeAutoRefreshReady ? (
                  <div className="flex flex-col items-center gap-2.5 rounded-xl border border-status-warn/35 bg-status-warn/10 px-4 py-5 text-center">
                    <p className="text-xs font-semibold text-primary">
                      다시 로그인하면 드라이브 백업 목록을 불러올 수 있습니다.
                    </p>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        void runAction(async () => {
                          await reauthenticateAndSync();
                          await fetchBackups();
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl bg-forest px-3.5 py-2 text-xs font-bold text-white hover:bg-forest-hover disabled:opacity-50"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      <span>다시 로그인 후 불러오기</span>
                    </button>
                  </div>
                ) : backups.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-subtle py-6 text-center text-xs text-secondary">
                    저장된 백업이 없습니다.
                  </div>
                ) : (
                  <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                    {backups.map((b) => (
                      <div
                        key={b.fileId}
                        className="flex items-center justify-between gap-2 rounded-xl border border-subtle bg-elevated/50 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-bold text-primary">{b.name}</div>
                          <div className="text-[11px] text-secondary tabular-nums">
                            {b.createdTime ? new Date(b.createdTime).toLocaleString('ko-KR') : ''}
                            {b.sizeBytes ? ` · ${(b.sizeBytes / 1024).toFixed(1)} KB` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRestore(b.fileId, b.name)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-xs font-bold text-forest hover:border-forest"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>복원</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 7. 데이터 가져오기 · 내보내기 (기본 접힘) */}
          <section className="px-4 py-3.5 sm:px-5">
            <button
              type="button"
              onClick={() => setJsonExpanded((v) => !v)}
              aria-expanded={jsonExpanded}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-primary">
                  <Download className="h-4 w-4 text-forest" />
                  <span>데이터 가져오기 · 내보내기</span>
                </h3>
                {bulkLabelProgress && (
                  <span className="rounded-full bg-forest/15 px-2 py-0.5 text-[10px] font-bold text-forest tabular-nums">
                    라벨 업로드 {bulkLabelProgress.current}/{bulkLabelProgress.total}
                  </span>
                )}
              </div>
              {jsonExpanded ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-secondary" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-secondary" />
              )}
            </button>

            {jsonExpanded && (
              <div className="mt-4 space-y-3 border-t border-subtle pt-4">
                <p className="text-xs text-secondary">
                  셀러 데이터를 파일로 백업하거나 복원합니다.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={exportLocalJson}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-bold text-primary hover:border-forest"
                  >
                    <Download className="h-3.5 w-3.5 text-forest" />
                    <span>데이터 내보내기</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-bold text-primary hover:border-burgundy"
                  >
                    <Upload className="h-3.5 w-3.5 text-burgundy" />
                    <span>데이터 가져오기</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(bulkLabelProgress)}
                    onClick={() => labelsBundleInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-bold text-primary hover:border-forest disabled:opacity-50"
                  >
                    <Images className="h-3.5 w-3.5 text-forest" />
                    <span>
                      {bulkLabelProgress
                        ? `라벨 업로드 중... (${bulkLabelProgress.current}/${bulkLabelProgress.total})`
                        : '라벨 사진 일괄 등록'}
                    </span>
                  </button>
                </div>
                <p className="text-[11px] text-secondary">
                  준비한 라벨 묶음 파일을 선택하면 한 번에 등록됩니다.
                </p>
              </div>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json,text/plain,*/*"
              className="hidden"
              onChange={(e) => void handleImportFile(e)}
            />
            <input
              ref={labelsBundleInputRef}
              type="file"
              accept=".json,application/json,text/plain,*/*"
              className="hidden"
              onChange={(e) => void handleImportLabelsBundle(e)}
            />
          </section>

          {/* 8. 지출 집계 시작일 (기본 접힘) */}
          <section className="px-4 py-3.5 sm:px-5">
            <button
              type="button"
              onClick={() => setTrackingDateExpanded((v) => !v)}
              aria-expanded={trackingDateExpanded}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="flex items-center gap-2 text-sm font-bold text-primary">
                  <CalendarRange className="h-4 w-4 text-forest" />
                  <span>지출 집계 시작일</span>
                </h3>
                <span className="rounded-full bg-elevated px-2 py-0.5 text-[10px] font-semibold tabular-nums text-secondary">
                  {db.metadata.trackingSinceDate}
                </span>
              </div>
              {trackingDateExpanded ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-secondary" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-secondary" />
              )}
            </button>

            {trackingDateExpanded && (
              <div className="mt-4 space-y-3 border-t border-subtle pt-4">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    aria-label="지출 집계 시작일"
                    value={trackingDate}
                    onChange={(e) => setTrackingDate(e.target.value)}
                    className="min-w-0 max-w-full appearance-none rounded-xl border border-subtle bg-elevated px-3 py-2 text-left text-xs font-bold tabular-nums text-primary"
                  />
                  <button
                    type="button"
                    disabled={actionBusy || !isTrackingDateValid}
                    onClick={() =>
                      void runAction(() => updateTrackingSinceDate(trackingDate, recalcAll))
                    }
                    className="rounded-xl bg-forest px-3.5 py-2 text-xs font-bold text-white hover:bg-forest-hover disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    저장
                  </button>
                </div>
                {!isTrackingDateValid && (
                  <p className="text-[11px] font-semibold text-status-danger">
                    유효한 날짜(YYYY-MM-DD)를 입력해 주세요.
                  </p>
                )}
                <label className="flex items-center gap-2 text-xs text-secondary">
                  <input
                    type="checkbox"
                    checked={recalcAll}
                    onChange={(e) => setRecalcAll(e.target.checked)}
                    className="accent-forest"
                  />
                  <span>기존 와인도 새 시작일 기준으로 다시 계산</span>
                </label>
              </div>
            )}
          </section>
        </div>

        {/* 9. 이 기기 데이터 초기화 */}
        <section className="flex items-center justify-between gap-3 rounded-2xl border border-status-danger/30 bg-status-danger/5 px-4 py-3.5 sm:px-5">
          <div>
            <h3 className="text-xs font-bold text-status-danger">이 기기 데이터 초기화</h3>
            <p className="text-[11px] text-secondary">
              임시 데이터를 비우고 처음 화면으로 돌아갑니다. (Google Drive 데이터는 유지)
            </p>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-status-danger/40 bg-surface px-3 py-2 text-xs font-bold text-status-danger hover:bg-status-danger hover:text-white"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>초기화</span>
          </button>
        </section>

        <footer className="pb-1 pt-2 text-center">
          <button
            type="button"
            onClick={() => void handleCopyVersion()}
            aria-label={`앱 버전 ${appVersionLabel} 복사`}
            title="탭하여 버전 정보 복사"
            className="rounded-lg px-2.5 py-1 text-[11px] font-medium tabular-nums text-secondary/75 transition-colors hover:text-primary active:opacity-70"
          >
            {appVersionLabel}
          </button>
        </footer>
      </div>

      {/* 라벨 일괄 등록 시 기존 라벨 중복 처리 3버튼 확인 모달 */}
      <BottomSheet
        open={Boolean(pendingLabelImport)}
        onClose={() => void handleConfirmLabelImport('cancel')}
        title="이미 라벨이 등록된 와인이 포함되어 있습니다"
        subtitle={
          pendingLabelImport
            ? `총 ${pendingLabelImport.bundle.items.length}건 중 ${pendingLabelImport.overlapCount}건은 이미 라벨이 등록되어 있습니다.`
            : undefined
        }
      >
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => void handleConfirmLabelImport('skip_existing')}
            className="flex w-full items-center gap-3 rounded-xl bg-forest px-4 py-3 text-left text-white hover:bg-forest-hover"
          >
            <Images className="h-5 w-5 shrink-0" />
            <div>
              <div className="text-sm font-bold">미등록 와인만 새로 적용 (권장)</div>
              <div className="text-xs opacity-90">
                기존 라벨 {pendingLabelImport?.overlapCount ?? 0}건은 유지하고 라벨이 없는 와인만 업로드합니다.
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmLabelImport('overwrite_all')}
            className="flex w-full items-center gap-3 rounded-xl border border-burgundy/40 bg-burgundy/10 px-4 py-3 text-left text-primary hover:bg-burgundy/15"
          >
            <UploadCloud className="h-5 w-5 shrink-0 text-burgundy" />
            <div>
              <div className="text-sm font-bold text-burgundy">기존 라벨도 새 이미지로 덮어쓰기</div>
              <div className="text-xs text-secondary">
                기존 라벨 파일을 새 이미지로 교체하며, 더 이상 쓰이지 않는 이전 파일은 자동 삭제됩니다.
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmLabelImport('cancel')}
            className="w-full rounded-xl border border-subtle bg-elevated py-2.5 text-xs font-bold text-secondary hover:text-primary"
          >
            업로드 취소
          </button>
        </div>
      </BottomSheet>

      {/* T5 보강: 로컬 → Google Drive 전환 시 기존 Drive 파일 존재 확인 모달 */}
      <BottomSheet
        open={Boolean(modeSwitchConflict)}
        onClose={() => void resolveModeSwitchConflict('cancel')}
        title="Google Drive에 기존 데이터가 있습니다"
        subtitle="로컬 데이터와 원격 Drive 데이터 중 어느 쪽을 사용할지 선택해 주세요."
      >
        <div className="space-y-3">
          {modeSwitchConflict && (
            <p className="rounded-xl bg-elevated px-3.5 py-2.5 text-xs text-secondary tabular-nums">
              원격 Drive 마지막 수정:{' '}
              <strong className="text-primary">
                {new Date(modeSwitchConflict.remoteModifiedTime).toLocaleString('ko-KR')}
              </strong>
            </p>
          )}
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => void runAction(() => resolveModeSwitchConflict('use_remote'))}
            className="flex w-full items-center gap-3 rounded-xl bg-forest px-4 py-3 text-left text-white hover:bg-forest-hover disabled:opacity-50"
          >
            <CloudDownload className="h-5 w-5 shrink-0" />
            <div>
              <div className="text-sm font-bold">원격 Google Drive 데이터 불러오기 (권장)</div>
              <div className="text-xs opacity-90">현재 로컬 데이터를 교체하고 Drive 데이터로 전환합니다.</div>
            </div>
          </button>
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => void runAction(() => resolveModeSwitchConflict('overwrite_remote'))}
            className="flex w-full items-center gap-3 rounded-xl border border-burgundy/40 bg-burgundy/10 px-4 py-3 text-left text-primary hover:bg-burgundy/15 disabled:opacity-50"
          >
            <UploadCloud className="h-5 w-5 shrink-0 text-burgundy" />
            <div>
              <div className="text-sm font-bold text-burgundy">현재 로컬 데이터로 Drive 덮어쓰기</div>
              <div className="text-xs text-secondary">
                기존 Drive 데이터는 자동 백업된 뒤 현재 로컬 데이터로 덮어씁니다.
              </div>
            </div>
          </button>
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => void runAction(() => resolveModeSwitchConflict('cancel'))}
            className="w-full rounded-xl border border-subtle bg-elevated py-2.5 text-xs font-bold text-secondary hover:text-primary disabled:opacity-50"
          >
            취소 (로컬 모드 유지)
          </button>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={Boolean(confirmDialog)}
        title={confirmDialog?.title ?? ''}
        message={confirmDialog?.message ?? ''}
        confirmLabel={confirmDialog?.confirmLabel}
        tone={confirmDialog?.tone}
        busy={confirmBusy}
        onCancel={() => setConfirmDialog(null)}
        onConfirm={async () => {
          if (!confirmDialog || confirmBusy) return;
          setConfirmBusy(true);
          try {
            await confirmDialog.onConfirm();
            setConfirmDialog(null);
          } finally {
            setConfirmBusy(false);
          }
        }}
      />
    </div>
  );
}
