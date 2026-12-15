import type { WineDatabase } from '@/types/schema';
import { parseWineDatabase } from '@/types/validation';
import { ensureAccessToken, invalidateAuthToken, isNativeAuth } from '@/services/auth/googleAuth';
import {
  AuthRequiredError,
  ConflictError,
  FileNotFoundError,
  type BackupSnapshot,
  type RemoteFileMeta,
  type SaveDbOptions,
  type StorageAdapter,
} from './types';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SPREADSHEET_MIME = 'application/vnd.google-apps.spreadsheet';

const ROOT_FOLDER_NAME = 'JH_Wine_Forest';
const BACKUP_FOLDER_NAME = 'backups';
const PHOTO_FOLDER_NAME = 'photos';
const DB_FILE_NAME = 'wine_db.json';
const INSTOCK_SHEET_NAME = 'Wine_Forest_InStock';
const INSTOCK_SHEET_KIND = 'instock_sheet';
const APP_PROP_KEY = 'jhApp';
const APP_PROP_VAL = 'wine-forest';

export interface InStockSheetSyncResult {
  fileId: string;
  modifiedTime: string;
  webViewLink: string;
}

interface DriveFileItem {
  id: string;
  name: string;
  modifiedTime?: string;
  createdTime?: string;
  size?: string;
  webViewLink?: string;
}

export class GoogleDriveAdapter implements StorageAdapter {
  private workspaceIds: {
    rootFolderId: string;
    backupFolderId: string;
    photoFolderId: string;
  } | null = null;
  private workspacePromise: Promise<{
    rootFolderId: string;
    backupFolderId: string;
    photoFolderId: string;
  }> | null = null;
  private cachedSheetFileId: string | null = null;

  private async fetchDrive(
    url: string,
    init: RequestInit = {},
    retried = false,
    options?: { allowNotFound?: boolean },
  ): Promise<Response> {
    const token = await ensureAccessToken();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    const response = await fetch(url, { ...init, headers });
    if (response.status === 401) {
      if (isNativeAuth() && !retried) {
        await ensureAccessToken({ forceRefresh: true });
        return this.fetchDrive(url, init, true, options);
      }
      invalidateAuthToken();
      throw new AuthRequiredError('구글 인증이 만료되었습니다. 1클릭 재인증을 진행해 주세요.');
    }
    if (options?.allowNotFound && response.status === 404) {
      return response;
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`Google Drive API 오류 (${response.status}): ${detail || response.statusText}`);
    }
    return response;
  }

  private async findFolder(name: string, parentId?: string): Promise<string | null> {
    const parentClause = parentId ? `'${parentId}' in parents` : `'root' in parents`;
    // 먼저 appProperties 태그가 있는 폴더를 오래된 기준(원본 폴더 우선)으로 검색
    const taggedQ = [
      `name = '${name}'`,
      `mimeType = '${FOLDER_MIME}'`,
      'trashed = false',
      parentClause,
      `appProperties has { key='${APP_PROP_KEY}' and value='${APP_PROP_VAL}' }`,
    ].join(' and ');

    const taggedParams = new URLSearchParams({
      q: taggedQ,
      fields: 'files(id,name,createdTime,modifiedTime)',
      orderBy: 'createdTime asc',
      pageSize: '5',
    });
    const taggedRes = await this.fetchDrive(`${DRIVE_API_BASE}/files?${taggedParams}`);
    const taggedJson = (await taggedRes.json()) as { files?: DriveFileItem[] };
    if (taggedJson.files && taggedJson.files.length > 0) {
      if (taggedJson.files.length > 1) {
        console.warn(`[JH Wine Forest] 중복 폴더(${name}) 감지 — 최초 생성된 원본 폴더를 사용합니다.`);
      }
      return taggedJson.files[0].id;
    }

    // 태그 없는 기존 폴더 fallback 검색
    const fallbackQ = [
      `name = '${name}'`,
      `mimeType = '${FOLDER_MIME}'`,
      'trashed = false',
      parentClause,
    ].join(' and ');
    const fallbackParams = new URLSearchParams({
      q: fallbackQ,
      fields: 'files(id,name,createdTime,modifiedTime)',
      orderBy: 'createdTime asc',
      pageSize: '5',
    });
    const fallbackRes = await this.fetchDrive(`${DRIVE_API_BASE}/files?${fallbackParams}`);
    const fallbackJson = (await fallbackRes.json()) as { files?: DriveFileItem[] };
    return fallbackJson.files?.[0]?.id ?? null;
  }

  private async createFolder(name: string, parentId?: string): Promise<string> {
    const metadata: Record<string, unknown> = {
      name,
      mimeType: FOLDER_MIME,
      appProperties: { [APP_PROP_KEY]: APP_PROP_VAL },
    };
    if (parentId) {
      metadata.parents = [parentId];
    }
    const res = await this.fetchDrive(`${DRIVE_API_BASE}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metadata),
    });
    const created = (await res.json()) as { id: string };
    return created.id;
  }

  async ensureWorkspace(): Promise<{
    rootFolderId: string;
    backupFolderId: string;
    photoFolderId: string;
  }> {
    if (this.workspaceIds) {
      return this.workspaceIds;
    }
    if (this.workspacePromise) {
      return this.workspacePromise;
    }

    const task = (async () => {
      const rootFolderId =
        (await this.findFolder(ROOT_FOLDER_NAME)) ?? (await this.createFolder(ROOT_FOLDER_NAME));

      const [backupFolderId, photoFolderId] = await Promise.all([
        this.findFolder(BACKUP_FOLDER_NAME, rootFolderId).then(
          (id) => id ?? this.createFolder(BACKUP_FOLDER_NAME, rootFolderId),
        ),
        this.findFolder(PHOTO_FOLDER_NAME, rootFolderId).then(
          (id) => id ?? this.createFolder(PHOTO_FOLDER_NAME, rootFolderId),
        ),
      ]);

      this.workspaceIds = { rootFolderId, backupFolderId, photoFolderId };
      return this.workspaceIds;
    })();

    this.workspacePromise = task;
    try {
      return await task;
    } finally {
      if (this.workspacePromise === task) {
        this.workspacePromise = null;
      }
    }
  }

  resetWorkspaceCache(): void {
    this.workspaceIds = null;
    this.workspacePromise = null;
    this.cachedSheetFileId = null;
  }

  /**
   * 현재 Drive 액세스 토큰의 Google 계정 이메일 조회 (추가 OAuth 스코프 없이 drive.file 스코프로 조회 가능)
   * - 웹 GIS 환경에서 계정 전환 감지용 best-effort 조회이며 실패 시 null 반환
   */
  async getAccountEmail(): Promise<string | null> {
    try {
      const res = await this.fetchDrive(`${DRIVE_API_BASE}/about?fields=user(emailAddress)`);
      const json = (await res.json()) as { user?: { emailAddress?: unknown } };
      const email =
        typeof json?.user?.emailAddress === 'string' ? json.user.emailAddress.trim() : '';
      return email || null;
    } catch {
      return null;
    }
  }

  async findDbFile(): Promise<RemoteFileMeta | null> {
    const { rootFolderId } = await this.ensureWorkspace();
    const q = [
      `name = '${DB_FILE_NAME}'`,
      `'${rootFolderId}' in parents`,
      'trashed = false',
    ].join(' and ');
    const params = new URLSearchParams({
      q,
      fields: 'files(id,name,modifiedTime)',
      orderBy: 'modifiedTime desc',
      pageSize: '5',
    });
    const res = await this.fetchDrive(`${DRIVE_API_BASE}/files?${params}`);
    const json = (await res.json()) as { files?: DriveFileItem[] };
    const files = json.files ?? [];
    if (files.length === 0) return null;
    if (files.length > 1) {
      console.warn('[JH Wine Forest] 중복 wine_db.json 감지 — 최신 modifiedTime 파일을 사용합니다.');
    }
    const latest = files[0];
    return {
      fileId: latest.id,
      modifiedTime: latest.modifiedTime ?? new Date().toISOString(),
    };
  }

  async getFileModifiedTime(fileId: string): Promise<string> {
    const res = await this.fetchDrive(
      `${DRIVE_API_BASE}/files/${fileId}?fields=modifiedTime,trashed`,
      {},
      false,
      { allowNotFound: true },
    );
    if (res.status === 404) {
      throw new FileNotFoundError(fileId);
    }
    const meta = (await res.json()) as { modifiedTime: string; trashed?: boolean };
    if (meta.trashed) {
      throw new FileNotFoundError(fileId);
    }
    return meta.modifiedTime;
  }

  async loadDb(fileId: string): Promise<{ data: WineDatabase; modifiedTime: string }> {
    // modifiedTime을 본문(alt=media)보다 선행 조회해 구버전 본문에 신버전 시각이 찍히는 역전 차단
    const modifiedTime = await this.getFileModifiedTime(fileId);
    const contentRes = await this.fetchDrive(`${DRIVE_API_BASE}/files/${fileId}?alt=media`);
    const raw = (await contentRes.json()) as unknown;
    const data = parseWineDatabase(raw);
    return { data, modifiedTime };
  }

  private buildMultipartBody(
    metadata: Record<string, unknown>,
    content: string,
    boundary: string,
    contentMimeType = 'application/json; charset=UTF-8',
  ): string {
    return [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(metadata),
      `--${boundary}`,
      `Content-Type: ${contentMimeType}`,
      '',
      content,
      `--${boundary}--`,
    ].join('\r\n');
  }

  /**
   * JH_Wine_Forest/ 내 보유 와인 Google 스프레드시트(Wine_Forest_InStock) 탐색
   * - Gemini 스킬 / NotebookLM 링크 유지를 위해 최초 생성된 동일 파일 ID를 우선 재사용
   */
  async findInStockSheet(): Promise<InStockSheetSyncResult | null> {
    const { rootFolderId } = await this.ensureWorkspace();
    const taggedQ = [
      `mimeType = '${SPREADSHEET_MIME}'`,
      `'${rootFolderId}' in parents`,
      'trashed = false',
      `appProperties has { key='${APP_PROP_KEY}' and value='${APP_PROP_VAL}' }`,
      `appProperties has { key='jhKind' and value='${INSTOCK_SHEET_KIND}' }`,
    ].join(' and ');

    const taggedParams = new URLSearchParams({
      q: taggedQ,
      fields: 'files(id,name,modifiedTime,webViewLink)',
      orderBy: 'createdTime asc',
      pageSize: '5',
    });
    const taggedRes = await this.fetchDrive(`${DRIVE_API_BASE}/files?${taggedParams}`);
    const taggedJson = (await taggedRes.json()) as { files?: DriveFileItem[] };
    const found = taggedJson.files?.[0];
    if (found) {
      this.cachedSheetFileId = found.id;
      return {
        fileId: found.id,
        modifiedTime: found.modifiedTime ?? new Date().toISOString(),
        webViewLink: found.webViewLink || `https://docs.google.com/spreadsheets/d/${found.id}/edit`,
      };
    }

    // 태그 없는 동일 파일명 fallback 검색
    const fallbackQ = [
      `name = '${INSTOCK_SHEET_NAME}'`,
      `mimeType = '${SPREADSHEET_MIME}'`,
      `'${rootFolderId}' in parents`,
      'trashed = false',
    ].join(' and ');
    const fallbackParams = new URLSearchParams({
      q: fallbackQ,
      fields: 'files(id,name,modifiedTime,webViewLink)',
      orderBy: 'createdTime asc',
      pageSize: '5',
    });
    const fallbackRes = await this.fetchDrive(`${DRIVE_API_BASE}/files?${fallbackParams}`);
    const fallbackJson = (await fallbackRes.json()) as { files?: DriveFileItem[] };
    const fallback = fallbackJson.files?.[0];
    if (!fallback) return null;
    this.cachedSheetFileId = fallback.id;
    return {
      fileId: fallback.id,
      modifiedTime: fallback.modifiedTime ?? new Date().toISOString(),
      webViewLink: fallback.webViewLink || `https://docs.google.com/spreadsheets/d/${fallback.id}/edit`,
    };
  }

  /**
   * 보유 와인 CSV를 JH_Wine_Forest/Wine_Forest_InStock 단일 Google 스프레드시트로 생성 또는 덮어쓰기.
   * - 추가 OAuth 스코프 없이 기존 drive.file 스코프로 동작
   * - 기존 시트가 있으면 동일 fileId에 PATCH(uploadType=media, text/csv)해 Gemini 스킬 링크를 유지
   */
  async syncInStockSheet(csvContent: string, knownFileId?: string | null): Promise<InStockSheetSyncResult> {
    let targetId = knownFileId || this.cachedSheetFileId;
    if (!targetId) {
      const existing = await this.findInStockSheet();
      targetId = existing?.fileId ?? null;
    }

    if (targetId) {
      const patchRes = await this.fetchDrive(
        `${DRIVE_UPLOAD_BASE}/files/${targetId}?uploadType=media&fields=id,modifiedTime,webViewLink`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'text/csv; charset=UTF-8' },
          body: csvContent,
        },
        false,
        { allowNotFound: true },
      );
      if (patchRes.status !== 404) {
        const updated = (await patchRes.json()) as {
          id: string;
          modifiedTime?: string;
          webViewLink?: string;
        };
        this.cachedSheetFileId = updated.id;
        return {
          fileId: updated.id,
          modifiedTime: updated.modifiedTime ?? new Date().toISOString(),
          webViewLink:
            updated.webViewLink || `https://docs.google.com/spreadsheets/d/${updated.id}/edit`,
        };
      }
      // 원격 시트가 삭제된 경우 캐시 비우고 아래에서 새로 생성
      this.cachedSheetFileId = null;
    }

    const { rootFolderId } = await this.ensureWorkspace();
    const boundary = `jh_wine_sheet_${Date.now()}`;
    const body = this.buildMultipartBody(
      {
        name: INSTOCK_SHEET_NAME,
        mimeType: SPREADSHEET_MIME,
        parents: [rootFolderId],
        appProperties: { [APP_PROP_KEY]: APP_PROP_VAL, jhKind: INSTOCK_SHEET_KIND },
      },
      csvContent,
      boundary,
      'text/csv; charset=UTF-8',
    );

    const createRes = await this.fetchDrive(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,modifiedTime,webViewLink`,
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      },
    );
    const created = (await createRes.json()) as {
      id: string;
      modifiedTime?: string;
      webViewLink?: string;
    };
    this.cachedSheetFileId = created.id;
    return {
      fileId: created.id,
      modifiedTime: created.modifiedTime ?? new Date().toISOString(),
      webViewLink:
        created.webViewLink || `https://docs.google.com/spreadsheets/d/${created.id}/edit`,
    };
  }

  async saveDb(
    fileId: string | null,
    data: WineDatabase,
    expectedModifiedTime: string | null,
    options?: SaveDbOptions,
  ): Promise<{ fileId: string; modifiedTime: string }> {
    const validated = parseWineDatabase(data);
    const jsonString = JSON.stringify(validated, null, 2);
    const forceOverwrite = Boolean(options?.forceOverwrite);

    if (fileId) {
      // 저장 직전 낙관적 잠금 충돌 검사 및 휴지통/삭제 여부 확인
      const remoteModifiedTime = await this.getFileModifiedTime(fileId);
      if (
        !forceOverwrite &&
        (expectedModifiedTime === null || remoteModifiedTime !== expectedModifiedTime)
      ) {
        throw new ConflictError(fileId, expectedModifiedTime, remoteModifiedTime);
      }

      const res = await this.fetchDrive(
        `${DRIVE_UPLOAD_BASE}/files/${fileId}?uploadType=media&fields=id,modifiedTime`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json; charset=UTF-8' },
          body: jsonString,
        },
        false,
        { allowNotFound: true },
      );
      if (res.status === 404) {
        throw new FileNotFoundError(fileId);
      }
      const updated = (await res.json()) as { id: string; modifiedTime: string };
      return { fileId: updated.id, modifiedTime: updated.modifiedTime };
    }

    // 최초 파일 생성 전 기존 파일 재확인(이전 생성 응답 유실 시 중복 wine_db.json 생성 방지 + 미동기화 무경고 덮어쓰기 차단)
    const existing = await this.findDbFile();
    if (existing) {
      if (
        !forceOverwrite &&
        (expectedModifiedTime === null || existing.modifiedTime !== expectedModifiedTime)
      ) {
        throw new ConflictError(existing.fileId, expectedModifiedTime, existing.modifiedTime);
      }
      const res = await this.fetchDrive(
        `${DRIVE_UPLOAD_BASE}/files/${existing.fileId}?uploadType=media&fields=id,modifiedTime`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json; charset=UTF-8' },
          body: jsonString,
        },
      );
      const updated = (await res.json()) as { id: string; modifiedTime: string };
      return { fileId: updated.id, modifiedTime: updated.modifiedTime };
    }

    // 최초 파일 생성
    const { rootFolderId } = await this.ensureWorkspace();
    const boundary = `jh_wine_forest_${Date.now()}`;
    const body = this.buildMultipartBody(
      {
        name: DB_FILE_NAME,
        mimeType: 'application/json',
        parents: [rootFolderId],
        appProperties: { [APP_PROP_KEY]: APP_PROP_VAL },
      },
      jsonString,
      boundary,
    );

    const res = await this.fetchDrive(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,modifiedTime`,
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      },
    );
    const created = (await res.json()) as { id: string; modifiedTime: string };
    return { fileId: created.id, modifiedTime: created.modifiedTime };
  }

  async createBackup(data: WineDatabase, fileName: string): Promise<BackupSnapshot> {
    const validated = parseWineDatabase(data);
    const { backupFolderId } = await this.ensureWorkspace();
    const jsonString = JSON.stringify(validated, null, 2);
    const boundary = `jh_wine_backup_${Date.now()}`;

    const body = this.buildMultipartBody(
      {
        name: fileName,
        mimeType: 'application/json',
        parents: [backupFolderId],
        appProperties: { [APP_PROP_KEY]: APP_PROP_VAL, jhKind: 'backup' },
      },
      jsonString,
      boundary,
    );

    const res = await this.fetchDrive(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,createdTime,size`,
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      },
    );
    const created = (await res.json()) as DriveFileItem;
    return {
      fileId: created.id,
      name: created.name,
      createdTime: created.createdTime ?? new Date().toISOString(),
      sizeBytes: created.size ? Number(created.size) : new Blob([jsonString]).size,
    };
  }

  async listBackups(): Promise<BackupSnapshot[]> {
    const { backupFolderId } = await this.ensureWorkspace();
    const q = [`'${backupFolderId}' in parents`, 'trashed = false'].join(' and ');
    const results: BackupSnapshot[] = [];
    let pageToken: string | undefined;
    const maxPages = 5;

    for (let page = 0; page < maxPages; page += 1) {
      const params = new URLSearchParams({
        q,
        fields: 'nextPageToken,files(id,name,createdTime,size)',
        orderBy: 'createdTime desc',
        pageSize: '100',
      });
      if (pageToken) {
        params.set('pageToken', pageToken);
      }
      const res = await this.fetchDrive(`${DRIVE_API_BASE}/files?${params}`);
      const json = (await res.json()) as { files?: DriveFileItem[]; nextPageToken?: string };
      for (const f of json.files ?? []) {
        results.push({
          fileId: f.id,
          name: f.name,
          createdTime: f.createdTime ?? '',
          sizeBytes: f.size ? Number(f.size) : undefined,
        });
      }
      if (!json.nextPageToken) break;
      pageToken = json.nextPageToken;
    }

    return results;
  }

  async loadBackup(fileId: string): Promise<WineDatabase> {
    const res = await this.fetchDrive(`${DRIVE_API_BASE}/files/${fileId}?alt=media`);
    const raw = (await res.json()) as unknown;
    return parseWineDatabase(raw);
  }

  async uploadPhoto(blob: Blob, fileName: string): Promise<{ fileId: string }> {
    const { photoFolderId } = await this.ensureWorkspace();
    const mimeType = blob.type || 'image/webp';
    const boundary = `jh_wine_photo_${Date.now()}`;
    const metadata = {
      name: fileName,
      mimeType,
      parents: [photoFolderId],
      appProperties: { [APP_PROP_KEY]: APP_PROP_VAL, jhKind: 'photo' },
    };

    const body = new Blob(
      [
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
        JSON.stringify(metadata),
        `\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
        blob,
        `\r\n--${boundary}--`,
      ],
      { type: `multipart/related; boundary=${boundary}` },
    );

    const res = await this.fetchDrive(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id`,
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      },
    );
    const created = (await res.json()) as { id: string };
    return { fileId: created.id };
  }

  async downloadPhoto(fileId: string): Promise<Blob> {
    const res = await this.fetchDrive(`${DRIVE_API_BASE}/files/${fileId}?alt=media`);
    return res.blob();
  }

  async deletePhoto(fileId: string): Promise<void> {
    await this.fetchDrive(
      `${DRIVE_API_BASE}/files/${fileId}`,
      { method: 'DELETE' },
      false,
      { allowNotFound: true },
    );
  }
}
