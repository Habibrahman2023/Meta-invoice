import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { WorkspaceBackupPayload } from './dataService';

export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
] as const;

const firebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const driveAuth = getAuth(firebaseApp);

const googleDriveProvider = new GoogleAuthProvider();
for (const scope of GOOGLE_DRIVE_SCOPES) {
  googleDriveProvider.addScope(scope);
}
googleDriveProvider.setCustomParameters({ prompt: 'select_account' });

// In-memory access token cache only (never stored in localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedGoogleUser: User | null = null;

export interface DriveFileEntry {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  size?: string;
  webViewLink?: string;
  backupDate?: string;
  parentFolderId?: string;
  parentFolderName?: string;
}

export interface DriveInspectResult {
  dateFolderId: string | null;
  existingJsonFile: DriveFileEntry | null;
  existingCsvFile: DriveFileEntry | null;
}

export type DriveUploadOutcome =
  | {
      status: 'exists_needs_confirmation';
      dateFolderId: string;
      existingFiles: DriveFileEntry[];
    }
  | {
      status: 'uploaded';
      dateFolderId: string;
      jsonFile: DriveFileEntry;
      csvFile: DriveFileEntry;
    };

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Google Drive session expired. Please reconnect with Google.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

export function getDhakaTodayString(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function initGoogleDriveAuth(
  onAuthSuccess?: (user: User, accessToken: string) => void,
  onAuthFailure?: (signedInUserWithoutToken?: User | null) => void
) {
  return onAuthStateChanged(driveAuth, (user) => {
    cachedGoogleUser = user;
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.(user);
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.(null);
    }
  });
}

export async function signInWithGoogleDrive(): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(driveAuth, googleDriveProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to acquire Google Drive access token.');
    }
    cachedAccessToken = credential.accessToken;
    cachedGoogleUser = result.user;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogleDrive(): Promise<void> {
  cachedAccessToken = null;
  cachedGoogleUser = null;
  await signOut(driveAuth);
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export function getCachedDriveUser(): User | null {
  return cachedGoogleUser;
}

export function clearCachedDriveToken(): void {
  cachedAccessToken = null;
}

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function driveFetchJson<T>(url: string, accessToken: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.headers || {}),
    },
  });
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthExpiredError();
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg =
      (data as any)?.error?.message ||
      (data as any)?.error_description ||
      `Google Drive request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

let gapiLoaderPromise: Promise<void> | null = null;

function loadGooglePickerApi(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Picker is only available in the browser.'));
  }
  const win = window as any;
  if (win.google?.picker && win.gapi) {
    return Promise.resolve();
  }
  if (gapiLoaderPromise) return gapiLoaderPromise;

  gapiLoaderPromise = new Promise<void>((resolve, reject) => {
    const onScriptReady = () => {
      if (!win.gapi) {
        gapiLoaderPromise = null;
        reject(new Error('Google API script failed to initialize.'));
        return;
      }
      win.gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => {
          gapiLoaderPromise = null;
          reject(new Error('Failed to load Google Picker library.'));
        },
        timeout: 12000,
        ontimeout: () => {
          gapiLoaderPromise = null;
          reject(new Error('Timed out loading Google Picker.'));
        },
      });
    };

    const existing = document.querySelector<HTMLScriptElement>('script[data-google-apis="true"]');
    if (existing) {
      if (win.gapi) {
        onScriptReady();
      } else {
        existing.addEventListener('load', onScriptReady, { once: true });
        existing.addEventListener(
          'error',
          () => {
            gapiLoaderPromise = null;
            reject(new Error('Failed to load Google APIs script.'));
          },
          { once: true }
        );
      }
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.dataset.googleApis = 'true';
    script.onload = onScriptReady;
    script.onerror = () => {
      gapiLoaderPromise = null;
      reject(new Error('Failed to load Google APIs script.'));
    };
    document.head.appendChild(script);
  });

  return gapiLoaderPromise;
}

export async function openDriveFolderPicker(
  accessToken: string,
  title?: string
): Promise<{ id: string; name: string } | null> {
  await loadGooglePickerApi();
  const win = window as any;
  const google = win.google;
  if (!google?.picker) {
    throw new Error('Google Picker is unavailable.');
  }

  const pickerOrigin =
    window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0
      ? window.location.ancestorOrigins[window.location.ancestorOrigins.length - 1]
      : window.location.origin;

  return new Promise<{ id: string; name: string } | null>((resolve) => {
    const folderView = new google.picker.DocsView(google.picker.ViewId.FOLDERS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMimeTypes('application/vnd.google-apps.folder');

    const builder = new google.picker.PickerBuilder()
      .addView(folderView)
      .setOAuthToken(accessToken)
      .setOrigin(pickerOrigin)
      .setCallback((data: any) => {
        if (data.action === google.picker.Action.PICKED && Array.isArray(data.docs) && data.docs[0]) {
          const picked = data.docs[0];
          resolve({
            id: String(picked.id),
            name: String(picked.name || 'Google Drive Folder'),
          });
        } else if (data.action === google.picker.Action.CANCEL) {
          resolve(null);
        }
      });

    if (title && typeof builder.setTitle === 'function') {
      builder.setTitle(title);
    }

    const picker = builder.build();
    picker.setVisible(true);
  });
}

export async function createDriveFolder(
  accessToken: string,
  name: string,
  parentId?: string
): Promise<DriveFileEntry> {
  const metadata: Record<string, any> = {
    name,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) {
    metadata.parents = [parentId];
  }
  return driveFetchJson<DriveFileEntry>(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,modifiedTime,webViewLink',
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(metadata),
    }
  );
}

export async function findDriveChildrenByName(
  accessToken: string,
  parentId: string,
  name: string,
  mimeType?: string
): Promise<DriveFileEntry[]> {
  const clauses = [
    `'${escapeDriveQuery(parentId)}' in parents`,
    `name = '${escapeDriveQuery(name)}'`,
    'trashed = false',
  ];
  if (mimeType) {
    clauses.push(`mimeType = '${escapeDriveQuery(mimeType)}'`);
  }
  const q = encodeURIComponent(clauses.join(' and '));
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,mimeType,modifiedTime,size,webViewLink)&pageSize=20&orderBy=modifiedTime desc`;
  const res = await driveFetchJson<{ files?: DriveFileEntry[] }>(url, accessToken);
  return Array.isArray(res.files) ? res.files : [];
}

export async function ensureDateSubfolder(
  accessToken: string,
  rootFolderId: string,
  dateStr: string
): Promise<DriveFileEntry> {
  const existing = await findDriveChildrenByName(
    accessToken,
    rootFolderId,
    dateStr,
    'application/vnd.google-apps.folder'
  );
  if (existing.length > 0) {
    return existing[0];
  }
  return createDriveFolder(accessToken, dateStr, rootFolderId);
}

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildInvoicesCsv(payload: WorkspaceBackupPayload, backupDate: string): string {
  const headers = [
    'Backup Date',
    'Invoice No',
    'Type',
    'Status',
    'Issue Date',
    'Due Date',
    'Client Name',
    'Business Profile',
    'Currency',
    'Subtotal',
    'Tax Rate (%)',
    'Tax Amount',
    'Discount',
    'Total Amount',
    'Items Summary',
    'Created By',
    'Notes',
  ];

  const rows = (payload.invoices || []).map((inv) => {
    const itemsSummary = Array.isArray(inv.lineItems)
      ? inv.lineItems.map((li) => `${li.name} x${li.quantity} (${li.lineTotal})`).join(' | ')
      : '';
    return [
      backupDate,
      inv.invoiceNumber,
      inv.docType,
      inv.status,
      inv.issueDate,
      inv.dueDate,
      inv.clientName,
      inv.profileName,
      inv.currency,
      inv.subtotal,
      inv.taxRate,
      inv.taxAmount,
      inv.discountAmount,
      inv.totalAmount,
      itemsSummary,
      inv.createdByName || inv.createdByEmail || '',
      inv.notes || '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}

export async function inspectDateBackupInDrive(
  accessToken: string,
  rootFolderId: string,
  dateStr: string
): Promise<DriveInspectResult> {
  const folders = await findDriveChildrenByName(
    accessToken,
    rootFolderId,
    dateStr,
    'application/vnd.google-apps.folder'
  );
  if (folders.length === 0) {
    return { dateFolderId: null, existingJsonFile: null, existingCsvFile: null };
  }
  const dateFolderId = folders[0].id;
  const jsonName = `invoice-backup-${dateStr}.json`;
  const csvName = `invoices-${dateStr}.csv`;
  const [jsonMatches, csvMatches] = await Promise.all([
    findDriveChildrenByName(accessToken, dateFolderId, jsonName),
    findDriveChildrenByName(accessToken, dateFolderId, csvName),
  ]);
  return {
    dateFolderId,
    existingJsonFile: jsonMatches[0] || null,
    existingCsvFile: csvMatches[0] || null,
  };
}

async function uploadMultipartFileToDrive(params: {
  accessToken: string;
  fileName: string;
  mimeType: string;
  content: string;
  parentFolderId: string;
  existingFileId?: string;
}): Promise<DriveFileEntry> {
  const { accessToken, fileName, mimeType, content, parentFolderId, existingFileId } = params;
  const boundary = `-------im_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const metadata = existingFileId
    ? { name: fileName, mimeType }
    : { name: fileName, mimeType, parents: [parentFolderId] };

  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}; charset=UTF-8\r\n\r\n` +
    `${content}\r\n` +
    `--${boundary}--`;

  const url = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size,webViewLink`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,size,webViewLink`;

  return driveFetchJson<DriveFileEntry>(url, accessToken, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });
}

export async function uploadDateBackupToDrive(params: {
  accessToken: string;
  rootFolderId: string;
  dateStr: string;
  payload: WorkspaceBackupPayload;
  allowOverwrite?: boolean;
}): Promise<DriveUploadOutcome> {
  const { accessToken, rootFolderId, dateStr, payload, allowOverwrite = false } = params;
  const inspected = await inspectDateBackupInDrive(accessToken, rootFolderId, dateStr);
  const existingFiles = [inspected.existingJsonFile, inspected.existingCsvFile].filter(
    (f): f is DriveFileEntry => Boolean(f)
  );

  if (!allowOverwrite && existingFiles.length > 0 && inspected.dateFolderId) {
    return {
      status: 'exists_needs_confirmation',
      dateFolderId: inspected.dateFolderId,
      existingFiles,
    };
  }

  const folder = inspected.dateFolderId
    ? { id: inspected.dateFolderId }
    : await ensureDateSubfolder(accessToken, rootFolderId, dateStr);

  const jsonName = `invoice-backup-${dateStr}.json`;
  const csvName = `invoices-${dateStr}.csv`;
  const jsonContent = JSON.stringify({ ...payload, backupDate: dateStr }, null, 2);
  const csvContent = buildInvoicesCsv(payload, dateStr);

  const [jsonFile, csvFile] = await Promise.all([
    uploadMultipartFileToDrive({
      accessToken,
      fileName: jsonName,
      mimeType: 'application/json',
      content: jsonContent,
      parentFolderId: folder.id,
      existingFileId: allowOverwrite ? inspected.existingJsonFile?.id : undefined,
    }),
    uploadMultipartFileToDrive({
      accessToken,
      fileName: csvName,
      mimeType: 'text/csv',
      content: csvContent,
      parentFolderId: folder.id,
      existingFileId: allowOverwrite ? inspected.existingCsvFile?.id : undefined,
    }),
  ]);

  return {
    status: 'uploaded',
    dateFolderId: folder.id,
    jsonFile: { ...jsonFile, backupDate: dateStr, parentFolderId: folder.id, parentFolderName: dateStr },
    csvFile: { ...csvFile, backupDate: dateStr, parentFolderId: folder.id, parentFolderName: dateStr },
  };
}

export async function listDriveBackupFiles(
  accessToken: string,
  rootFolderId: string
): Promise<DriveFileEntry[]> {
  if (!rootFolderId) return [];

  const qRoot = encodeURIComponent(`'${escapeDriveQuery(rootFolderId)}' in parents and trashed = false`);
  const rootRes = await driveFetchJson<{ files?: DriveFileEntry[] }>(
    `https://www.googleapis.com/drive/v3/files?q=${qRoot}&fields=files(id,name,mimeType,modifiedTime,size,webViewLink)&pageSize=50&orderBy=name desc`,
    accessToken
  );

  const rootItems = Array.isArray(rootRes.files) ? rootRes.files : [];
  const folders = rootItems
    .filter((f) => f.mimeType === 'application/vnd.google-apps.folder')
    .slice(0, 30);

  const results: DriveFileEntry[] = [];
  for (const item of rootItems) {
    if (item.mimeType !== 'application/vnd.google-apps.folder' && /\.json$/i.test(item.name)) {
      const dateMatch = item.name.match(/(\d{4}-\d{2}-\d{2})/);
      results.push({
        ...item,
        backupDate: dateMatch ? dateMatch[1] : undefined,
      });
    }
  }

  const folderBatches = await Promise.all(
    folders.map(async (folder) => {
      const qSub = encodeURIComponent(`'${escapeDriveQuery(folder.id)}' in parents and trashed = false`);
      const subRes = await driveFetchJson<{ files?: DriveFileEntry[] }>(
        `https://www.googleapis.com/drive/v3/files?q=${qSub}&fields=files(id,name,mimeType,modifiedTime,size,webViewLink)&pageSize=10&orderBy=modifiedTime desc`,
        accessToken
      );
      const files = Array.isArray(subRes.files) ? subRes.files : [];
      return files.map((file) => ({
        ...file,
        parentFolderId: folder.id,
        parentFolderName: folder.name,
        backupDate: /^\d{4}-\d{2}-\d{2}$/.test(folder.name)
          ? folder.name
          : file.name.match(/(\d{4}-\d{2}-\d{2})/)?.[1],
      }));
    })
  );

  for (const list of folderBatches) {
    results.push(...list);
  }

  return results.sort((a, b) => {
    const dA = a.backupDate || '';
    const dB = b.backupDate || '';
    if (dA !== dB) return dB.localeCompare(dA);
    return Date.parse(b.modifiedTime || '') - Date.parse(a.modifiedTime || '');
  });
}

export async function downloadDriveJsonBackup(
  accessToken: string,
  fileId: string
): Promise<WorkspaceBackupPayload> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new DriveAuthExpiredError();
  }
  if (!res.ok) {
    throw new Error(`Failed to download backup file from Google Drive (${res.status}).`);
  }
  const parsed = (await res.json()) as WorkspaceBackupPayload;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid JSON backup structure.');
  }
  return parsed;
}

export function triggerJsonBlobDownload(payload: WorkspaceBackupPayload, filename: string) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function triggerCsvBlobDownload(
  payload: WorkspaceBackupPayload,
  backupDate: string,
  filename: string
) {
  const csv = buildInvoicesCsv(payload, backupDate);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
