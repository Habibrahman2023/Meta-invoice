import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  CloudUpload,
  Download,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
  FolderOpen,
  FolderPlus,
  HardDriveDownload,
  RefreshCw,
  RotateCcw,
  Unplug,
  X,
} from 'lucide-react';
import {
  createServerDailySnapshot,
  downloadServerDailySnapshot,
  fetchDriveBackupOverview,
  markServerSnapshotDriveSynced,
  saveDriveBackupSettings,
  type WorkspaceBackupPayload,
} from '../lib/dataService';
import {
  clearCachedDriveToken,
  createDriveFolder,
  downloadDriveJsonBackup,
  DriveAuthExpiredError,
  getCachedDriveUser,
  getDhakaTodayString,
  getDriveAccessToken,
  initGoogleDriveAuth,
  listDriveBackupFiles,
  openDriveFolderPicker,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  triggerCsvBlobDownload,
  triggerJsonBlobDownload,
  uploadDateBackupToDrive,
  type DriveFileEntry,
} from '../lib/googleDriveBackup';
import { useLanguage } from '../lib/i18n';
import type {
  DailyBackupSnapshotMeta,
  DriveBackupConfig,
  UserAccount,
} from '../types/invoice';

interface GoogleDriveBackupSectionProps {
  user: UserAccount;
  mobileToken: string | null;
  workspacePayload: Omit<WorkspaceBackupPayload, 'version' | 'exportedAt'>;
  onRestoreParsedBackup: (
    payload: Partial<WorkspaceBackupPayload>
  ) => Promise<{ profiles: number; clients: number; items: number; invoices: number }>;
  onNotify: (msg: string, tone?: 'info' | 'error') => void;
}

interface PendingOverwriteState {
  dateStr: string;
  snapshotId: string;
  payload: WorkspaceBackupPayload;
  existingFiles: DriveFileEntry[];
}

interface PendingRestoreState {
  sourceName: string;
  payload: WorkspaceBackupPayload;
  counts: {
    invoices: number;
    clients: number;
    profiles: number;
    items: number;
  };
}

function OfficialGoogleSignInButton({
  label,
  loading,
  onClick,
}: {
  label: string;
  loading?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={loading}
      onClick={onClick}
      data-keep-light="true"
      className="gsi-material-button inline-flex items-center justify-center gap-3 px-4 py-2.5 rounded-full bg-white hover:bg-slate-50 border border-slate-300 text-[#1f1f1f] text-xs font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
    >
      <span className="w-4 h-4 shrink-0 inline-flex items-center justify-center" aria-hidden="true">
        <svg
          version="1.1"
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 48 48"
          className="w-4 h-4 block"
        >
          <path
            fill="#EA4335"
            d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
          />
          <path
            fill="#4285F4"
            d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
          />
          <path
            fill="#FBBC05"
            d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
          />
          <path
            fill="#34A853"
            d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
          />
          <path fill="none" d="M0 0h48v48H0z" />
        </svg>
      </span>
      <span className="font-medium tracking-[0.01em]">{label}</span>
    </button>
  );
}

const DEFAULT_CONFIG: DriveBackupConfig = {
  enabled: false,
  folderId: '',
  folderName: '',
  accountEmail: '',
  lastBackupDate: '',
  lastBackupAt: '',
};

export function GoogleDriveBackupSection({
  user,
  mobileToken,
  workspacePayload,
  onRestoreParsedBackup,
  onNotify,
}: GoogleDriveBackupSectionProps) {
  const { t, lang } = useLanguage();

  const [config, setConfig] = useState<DriveBackupConfig>(DEFAULT_CONFIG);
  const [snapshots, setSnapshots] = useState<DailyBackupSnapshotMeta[]>([]);
  const [driveFiles, setDriveFiles] = useState<DriveFileEntry[]>([]);

  const [needsAuth, setNeedsAuth] = useState<boolean>(() => !getDriveAccessToken());
  const [driveEmail, setDriveEmail] = useState<string>(
    () => getCachedDriveUser()?.email || ''
  );

  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingDriveFiles, setLoadingDriveFiles] = useState(false);
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const [pickingFolder, setPickingFolder] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [togglingAuto, setTogglingAuto] = useState(false);
  const [backingUpNow, setBackingUpNow] = useState(false);
  const [syncingPending, setSyncingPending] = useState(false);
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const [pendingOverwrite, setPendingOverwrite] = useState<PendingOverwriteState | null>(null);
  const [confirmingOverwrite, setConfirmingOverwrite] = useState(false);

  const [pendingRestore, setPendingRestore] = useState<PendingRestoreState | null>(null);
  const [confirmingRestore, setConfirmingRestore] = useState(false);

  const handleDriveAuthFailure = useCallback((err: unknown) => {
    if (err instanceof DriveAuthExpiredError) {
      clearCachedDriveToken();
      setNeedsAuth(true);
    }
    const msg = err instanceof Error ? err.message : 'Google Drive action failed.';
    setErrorMsg(msg);
  }, []);

  const refreshOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const overview = await fetchDriveBackupOverview(mobileToken);
      setConfig(overview.config);
      setSnapshots(overview.snapshots);
      if (overview.config.accountEmail && !driveEmail) {
        setDriveEmail(overview.config.accountEmail);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load backup settings.');
    } finally {
      setLoadingOverview(false);
    }
  }, [mobileToken, driveEmail]);

  const refreshDriveFilesList = useCallback(
    async (folderId: string, tokenOverride?: string) => {
      const token = tokenOverride || getDriveAccessToken();
      if (!token || !folderId) {
        setDriveFiles([]);
        return;
      }
      setLoadingDriveFiles(true);
      try {
        const files = await listDriveBackupFiles(token, folderId);
        setDriveFiles(files);
      } catch (err) {
        handleDriveAuthFailure(err);
      } finally {
        setLoadingDriveFiles(false);
      }
    },
    [handleDriveAuthFailure]
  );

  useEffect(() => {
    void refreshOverview();
  }, [refreshOverview]);

  useEffect(() => {
    const unsubscribe = initGoogleDriveAuth(
      (gUser) => {
        setNeedsAuth(false);
        if (gUser.email) setDriveEmail(gUser.email);
      },
      () => {
        setNeedsAuth(true);
      }
    );
    return unsubscribe;
  }, []);

  useEffect(() => {
    const token = getDriveAccessToken();
    if (!needsAuth && token && config.folderId) {
      void refreshDriveFilesList(config.folderId, token);
    }
  }, [needsAuth, config.folderId, refreshDriveFilesList]);

  const pendingSnapshots = useMemo(
    () => snapshots.filter((s) => !s.driveSyncedAt),
    [snapshots]
  );

  const handleGoogleConnect = async () => {
    setErrorMsg('');
    setSigningInGoogle(true);
    try {
      const { user: gUser, accessToken } = await signInWithGoogleDrive();
      setNeedsAuth(false);
      const email = gUser.email || config.accountEmail || '';
      setDriveEmail(email);
      const updated = await saveDriveBackupSettings(mobileToken, {
        accountEmail: email,
      });
      setConfig(updated);
      if (updated.folderId) {
        await refreshDriveFilesList(updated.folderId, accessToken);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to sign in with Google.');
    } finally {
      setSigningInGoogle(false);
    }
  };

  const handleGoogleDisconnect = async () => {
    setErrorMsg('');
    try {
      await signOutGoogleDrive();
      setNeedsAuth(true);
      setDriveFiles([]);
      setDriveEmail('');
      const updated = await saveDriveBackupSettings(mobileToken, {
        enabled: false,
        accountEmail: '',
      });
      setConfig(updated);
      onNotify(t('driveBackup.toastDisconnected'));
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to disconnect Google Drive.');
    }
  };

  const handlePickFolder = async () => {
    setErrorMsg('');
    const token = getDriveAccessToken();
    if (!token) {
      setNeedsAuth(true);
      setErrorMsg(t('driveBackup.sessionNeedsSignIn'));
      return;
    }
    setPickingFolder(true);
    try {
      const picked = await openDriveFolderPicker(token, t('driveBackup.pickFolderBtn'));
      if (!picked) return;
      const updated = await saveDriveBackupSettings(mobileToken, {
        folderId: picked.id,
        folderName: picked.name,
        accountEmail: driveEmail || config.accountEmail,
      });
      setConfig(updated);
      onNotify(t('driveBackup.toastFolderSelected', { name: picked.name }));
      await refreshDriveFilesList(picked.id, token);
    } catch (err) {
      handleDriveAuthFailure(err);
    } finally {
      setPickingFolder(false);
    }
  };

  const handleCreateDefaultFolder = async () => {
    setErrorMsg('');
    const token = getDriveAccessToken();
    if (!token) {
      setNeedsAuth(true);
      setErrorMsg(t('driveBackup.sessionNeedsSignIn'));
      return;
    }
    setCreatingFolder(true);
    try {
      const folderName = 'InvoiceMaker Backups';
      const created = await createDriveFolder(token, folderName);
      const updated = await saveDriveBackupSettings(mobileToken, {
        folderId: created.id,
        folderName: created.name,
        accountEmail: driveEmail || config.accountEmail,
      });
      setConfig(updated);
      onNotify(t('driveBackup.toastFolderCreated', { name: created.name }));
      await refreshDriveFilesList(created.id, token);
    } catch (err) {
      handleDriveAuthFailure(err);
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleToggleAutoBackup = async () => {
    setErrorMsg('');
    setTogglingAuto(true);
    try {
      const nextEnabled = !config.enabled;
      const updated = await saveDriveBackupSettings(mobileToken, {
        enabled: nextEnabled,
      });
      setConfig(updated);
      await refreshOverview();
      onNotify(t('driveBackup.toastAutoSaved'));
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update auto-backup setting.');
    } finally {
      setTogglingAuto(false);
    }
  };

  const buildClientPayloadForSnapshot = (): Partial<WorkspaceBackupPayload> | undefined => {
    if (user.authMode === 'supabase') {
      return {
        version: 1,
        exportedAt: new Date().toISOString(),
        ...workspacePayload,
      };
    }
    return undefined;
  };

  const handleSaveTodaySnapshotOnly = async () => {
    setErrorMsg('');
    setSavingSnapshot(true);
    try {
      const today = getDhakaTodayString();
      const { snapshot } = await createServerDailySnapshot(mobileToken, {
        backupDate: today,
        payload: buildClientPayloadForSnapshot(),
      });
      await refreshOverview();
      onNotify(t('driveBackup.toastSnapshotSaved', { date: snapshot.backupDate }));
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to save daily snapshot.');
    } finally {
      setSavingSnapshot(false);
    }
  };

  const handleBackupNowToDrive = async () => {
    setErrorMsg('');
    const token = getDriveAccessToken();
    if (!token) {
      setNeedsAuth(true);
      setErrorMsg(t('driveBackup.sessionNeedsSignIn'));
      return;
    }
    if (!config.folderId) {
      setErrorMsg(t('driveBackup.noFolderSelected'));
      return;
    }

    setBackingUpNow(true);
    try {
      const today = getDhakaTodayString();
      const { snapshot, payload } = await createServerDailySnapshot(mobileToken, {
        backupDate: today,
        payload: buildClientPayloadForSnapshot(),
      });

      const outcome = await uploadDateBackupToDrive({
        accessToken: token,
        rootFolderId: config.folderId,
        dateStr: snapshot.backupDate,
        payload,
        allowOverwrite: false,
      });

      if (outcome.status === 'exists_needs_confirmation') {
        setPendingOverwrite({
          dateStr: snapshot.backupDate,
          snapshotId: snapshot.id,
          payload,
          existingFiles: outcome.existingFiles,
        });
        return;
      }

      const marked = await markServerSnapshotDriveSynced(mobileToken, snapshot.id);
      setConfig(marked.config);
      await Promise.all([refreshOverview(), refreshDriveFilesList(config.folderId, token)]);
      onNotify(t('driveBackup.toastBackedUp', { date: snapshot.backupDate }));
    } catch (err) {
      handleDriveAuthFailure(err);
    } finally {
      setBackingUpNow(false);
    }
  };

  const handleUploadSnapshotToDrive = async (snap: DailyBackupSnapshotMeta) => {
    setErrorMsg('');
    const token = getDriveAccessToken();
    if (!token) {
      setNeedsAuth(true);
      setErrorMsg(t('driveBackup.sessionNeedsSignIn'));
      return;
    }
    if (!config.folderId) {
      setErrorMsg(t('driveBackup.noFolderSelected'));
      return;
    }

    setBusyRowId(snap.id);
    try {
      const { payload } = await downloadServerDailySnapshot(mobileToken, snap.id);
      const outcome = await uploadDateBackupToDrive({
        accessToken: token,
        rootFolderId: config.folderId,
        dateStr: snap.backupDate,
        payload,
        allowOverwrite: false,
      });

      if (outcome.status === 'exists_needs_confirmation') {
        setPendingOverwrite({
          dateStr: snap.backupDate,
          snapshotId: snap.id,
          payload,
          existingFiles: outcome.existingFiles,
        });
        return;
      }

      const marked = await markServerSnapshotDriveSynced(mobileToken, snap.id);
      setConfig(marked.config);
      await Promise.all([refreshOverview(), refreshDriveFilesList(config.folderId, token)]);
      onNotify(t('driveBackup.toastBackedUp', { date: snap.backupDate }));
    } catch (err) {
      handleDriveAuthFailure(err);
    } finally {
      setBusyRowId(null);
    }
  };

  const handleSyncAllPendingToDrive = async () => {
    setErrorMsg('');
    const token = getDriveAccessToken();
    if (!token) {
      setNeedsAuth(true);
      setErrorMsg(t('driveBackup.sessionNeedsSignIn'));
      return;
    }
    if (!config.folderId) {
      setErrorMsg(t('driveBackup.noFolderSelected'));
      return;
    }

    setSyncingPending(true);
    let uploadedCount = 0;
    try {
      for (const snap of pendingSnapshots) {
        const { payload } = await downloadServerDailySnapshot(mobileToken, snap.id);
        const outcome = await uploadDateBackupToDrive({
          accessToken: token,
          rootFolderId: config.folderId,
          dateStr: snap.backupDate,
          payload,
          allowOverwrite: false,
        });
        if (outcome.status === 'uploaded') {
          await markServerSnapshotDriveSynced(mobileToken, snap.id);
          uploadedCount += 1;
        }
      }
      await Promise.all([refreshOverview(), refreshDriveFilesList(config.folderId, token)]);
      if (uploadedCount > 0) {
        onNotify(t('driveBackup.toastPendingSynced', { count: uploadedCount }));
      }
    } catch (err) {
      handleDriveAuthFailure(err);
    } finally {
      setSyncingPending(false);
    }
  };

  const handleConfirmOverwrite = async () => {
    if (!pendingOverwrite) return;
    const token = getDriveAccessToken();
    if (!token || !config.folderId) {
      setPendingOverwrite(null);
      setNeedsAuth(true);
      return;
    }

    setConfirmingOverwrite(true);
    setErrorMsg('');
    try {
      await uploadDateBackupToDrive({
        accessToken: token,
        rootFolderId: config.folderId,
        dateStr: pendingOverwrite.dateStr,
        payload: pendingOverwrite.payload,
        allowOverwrite: true,
      });
      const marked = await markServerSnapshotDriveSynced(mobileToken, pendingOverwrite.snapshotId);
      setConfig(marked.config);
      const completedDate = pendingOverwrite.dateStr;
      setPendingOverwrite(null);
      await Promise.all([refreshOverview(), refreshDriveFilesList(config.folderId, token)]);
      onNotify(t('driveBackup.toastBackedUp', { date: completedDate }));
    } catch (err) {
      handleDriveAuthFailure(err);
    } finally {
      setConfirmingOverwrite(false);
    }
  };

  const handlePrepareRestoreFromSnapshot = async (snap: DailyBackupSnapshotMeta) => {
    setErrorMsg('');
    setBusyRowId(`restore_${snap.id}`);
    try {
      const { payload } = await downloadServerDailySnapshot(mobileToken, snap.id);
      setPendingRestore({
        sourceName: `invoice-backup-${snap.backupDate}.json`,
        payload,
        counts: {
          invoices: Array.isArray(payload.invoices) ? payload.invoices.length : 0,
          clients: Array.isArray(payload.clients) ? payload.clients.length : 0,
          profiles: Array.isArray(payload.profiles) ? payload.profiles.length : 0,
          items: Array.isArray(payload.items) ? payload.items.length : 0,
        },
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to load snapshot for restore.');
    } finally {
      setBusyRowId(null);
    }
  };

  const handlePrepareRestoreFromDriveFile = async (file: DriveFileEntry) => {
    setErrorMsg('');
    const token = getDriveAccessToken();
    if (!token) {
      setNeedsAuth(true);
      setErrorMsg(t('driveBackup.sessionNeedsSignIn'));
      return;
    }
    setBusyRowId(`restore_${file.id}`);
    try {
      const payload = await downloadDriveJsonBackup(token, file.id);
      setPendingRestore({
        sourceName: file.name,
        payload,
        counts: {
          invoices: Array.isArray(payload.invoices) ? payload.invoices.length : 0,
          clients: Array.isArray(payload.clients) ? payload.clients.length : 0,
          profiles: Array.isArray(payload.profiles) ? payload.profiles.length : 0,
          items: Array.isArray(payload.items) ? payload.items.length : 0,
        },
      });
    } catch (err) {
      handleDriveAuthFailure(err);
    } finally {
      setBusyRowId(null);
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    setConfirmingRestore(true);
    setErrorMsg('');
    try {
      const counts = await onRestoreParsedBackup(pendingRestore.payload);
      setPendingRestore(null);
      onNotify(
        t('toast.backupRestored', {
          invoices: counts.invoices,
          clients: counts.clients,
        })
      );
    } catch (err: any) {
      setErrorMsg(err?.message || t('toast.backupInvalid'));
    } finally {
      setConfirmingRestore(false);
    }
  };

  const handleDownloadSnapshot = async (
    snap: DailyBackupSnapshotMeta,
    format: 'json' | 'csv'
  ) => {
    setBusyRowId(`${format}_${snap.id}`);
    try {
      const { payload } = await downloadServerDailySnapshot(mobileToken, snap.id);
      if (format === 'json') {
        triggerJsonBlobDownload(payload, `invoice-backup-${snap.backupDate}.json`);
      } else {
        triggerCsvBlobDownload(payload, snap.backupDate, `invoices-${snap.backupDate}.csv`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to download backup.');
    } finally {
      setBusyRowId(null);
    }
  };

  const formatTimestamp = (iso: string) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US', {
      timeZone: 'Asia/Dhaka',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const jsonDriveFiles = useMemo(
    () => driveFiles.filter((f) => /\.json$/i.test(f.name) || /\.csv$/i.test(f.name)),
    [driveFiles]
  );

  return (
    <div className="bg-[#F8F9FB] rounded-3xl border border-slate-200/80 p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-2xl bg-[#1677FF] text-white flex items-center justify-center shrink-0 mt-0.5">
            <CloudUpload className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">{t('driveBackup.title')}</h2>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              {t('driveBackup.subtitle')}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loadingOverview || loadingDriveFiles}
          onClick={() => {
            void refreshOverview();
            if (!needsAuth && config.folderId) {
              void refreshDriveFilesList(config.folderId);
            }
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-60 text-slate-700 text-xs font-bold cursor-pointer whitespace-nowrap self-start shrink-0"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-[#1677FF] ${
              loadingOverview || loadingDriveFiles ? 'animate-spin' : ''
            }`}
          />
          {t('driveBackup.refreshListBtn')}
        </button>
      </div>

      {errorMsg && (
        <div role="alert" className="px-4 py-2.5 rounded-xl bg-red-50 text-red-700 text-xs font-medium">
          {errorMsg}
        </div>
      )}

      {/* Account & Folder Status Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-2xl bg-white border border-slate-200/90 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold text-slate-500">
              {t('driveBackup.connectedAs')}
            </p>
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                !needsAuth
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-amber-50 text-amber-700'
              }`}
            >
              {!needsAuth ? t('settings.statusLinked') : t('settings.statusUnlinked')}
            </span>
          </div>

          <p className="text-xs font-mono font-semibold text-slate-900 truncate">
            {driveEmail || config.accountEmail || '—'}
          </p>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {needsAuth ? (
              <OfficialGoogleSignInButton
                label={
                  config.accountEmail
                    ? t('driveBackup.reconnectGoogle')
                    : t('driveBackup.connectGoogle')
                }
                loading={signingInGoogle}
                onClick={() => void handleGoogleConnect()}
              />
            ) : (
              <button
                type="button"
                onClick={() => void handleGoogleDisconnect()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-red-50 hover:bg-red-100 text-red-600 text-xs font-bold cursor-pointer transition-colors"
              >
                <Unplug className="w-3.5 h-3.5" />
                {t('driveBackup.disconnectGoogle')}
              </button>
            )}
          </div>
          {needsAuth && (
            <p className="text-[11px] text-slate-500 leading-relaxed">
              {t('driveBackup.sessionNeedsSignIn')}
            </p>
          )}
        </div>

        {/* Selected Drive Folder */}
        <div className="rounded-2xl bg-white border border-slate-200/90 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold text-slate-500">
              {t('driveBackup.folderLabel')}
            </p>
            {config.lastBackupDate && (
              <span className="text-[11px] font-mono font-semibold text-emerald-700">
                {config.lastBackupDate}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <FolderOpen className="w-4 h-4 text-[#1677FF] shrink-0" />
            <p className="text-xs font-bold text-slate-900 truncate">
              {config.folderName || t('driveBackup.noFolderSelected')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              disabled={needsAuth || pickingFolder || creatingFolder}
              onClick={() => void handlePickFolder()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition-colors whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              {t('driveBackup.pickFolderBtn')}
            </button>

            <button
              type="button"
              disabled={needsAuth || creatingFolder || pickingFolder}
              onClick={() => void handleCreateDefaultFolder()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 disabled:opacity-50 text-slate-800 text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap"
            >
              <FolderPlus className="w-3.5 h-3.5 text-[#1677FF]" />
              {creatingFolder ? t('driveBackup.creatingFolder') : t('driveBackup.createFolderBtn')}
            </button>
          </div>
        </div>
      </div>

      {/* Midnight 12:00 AM Auto-Backup Toggle */}
      <div className="rounded-2xl bg-white border border-slate-200/90 p-4 flex items-center justify-between gap-4">
        <div className="flex items-start gap-2.5 min-w-0">
          <Calendar className="w-4 h-4 text-[#1677FF] shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">{t('driveBackup.autoTitle')}</h3>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              {t('driveBackup.autoDesc')}
            </p>
            <p className="text-[11px] font-medium text-slate-500 mt-1.5">
              {t('driveBackup.lastSyncedLabel')}:{' '}
              <span className="font-semibold text-slate-800">
                {config.lastBackupAt
                  ? formatTimestamp(config.lastBackupAt)
                  : t('driveBackup.neverBackedUp')}
              </span>
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          disabled={togglingAuto}
          aria-checked={config.enabled}
          aria-label={t('driveBackup.autoTitle')}
          onClick={() => void handleToggleAutoBackup()}
          className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-60 ${
            config.enabled ? 'bg-[#1677FF]' : 'bg-slate-300'
          }`}
        >
          <span
            data-keep-light="true"
            className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
              config.enabled ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={needsAuth || !config.folderId || backingUpNow}
          onClick={() => void handleBackupNowToDrive()}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-50 text-white text-xs font-bold cursor-pointer whitespace-nowrap transition-colors"
        >
          <CloudUpload className="w-3.5 h-3.5" />
          {backingUpNow ? t('driveBackup.backingUp') : t('driveBackup.backupNowBtn')}
        </button>

        {!needsAuth && config.folderId && pendingSnapshots.length > 0 && (
          <button
            type="button"
            disabled={syncingPending}
            onClick={() => void handleSyncAllPendingToDrive()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer whitespace-nowrap transition-colors"
          >
            <HardDriveDownload className="w-3.5 h-3.5" />
            {syncingPending
              ? t('driveBackup.syncingPending')
              : t('driveBackup.syncPendingBtn', { count: pendingSnapshots.length })}
          </button>
        )}

        <button
          type="button"
          disabled={savingSnapshot}
          onClick={() => void handleSaveTodaySnapshotOnly()}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-60 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors"
        >
          <Calendar className="w-3.5 h-3.5 text-[#1677FF]" />
          {t('driveBackup.takeSnapshotBtn')}
        </button>
      </div>

      {/* Server Daily Snapshots List (Date-by-Date) */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
          {t('driveBackup.serverSnapshotsTitle')}
        </h3>

        {snapshots.length === 0 ? (
          <div className="rounded-2xl bg-white border border-slate-200/90 p-4 text-xs text-slate-500">
            {t('driveBackup.serverSnapshotsEmpty')}
          </div>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {snapshots.map((snap) => (
              <div
                key={snap.id}
                className="rounded-2xl bg-white border border-slate-200/90 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono font-bold text-slate-900">
                      {snap.backupDate}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        snap.driveSyncedAt
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      }`}
                    >
                      {snap.driveSyncedAt ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : null}
                      {snap.driveSyncedAt
                        ? t('driveBackup.badgeSynced')
                        : t('driveBackup.badgePending')}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {t('driveBackup.countsSummary', {
                      invoices: snap.invoiceCount,
                      clients: snap.clientCount,
                      profiles: snap.profileCount,
                      items: snap.itemCount,
                    })}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={busyRowId === `json_${snap.id}`}
                    onClick={() => void handleDownloadSnapshot(snap, 'json')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-slate-700 text-[11px] font-semibold cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    {t('driveBackup.downloadJson')}
                  </button>

                  <button
                    type="button"
                    disabled={busyRowId === `csv_${snap.id}`}
                    onClick={() => void handleDownloadSnapshot(snap, 'csv')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-slate-700 text-[11px] font-semibold cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3 h-3" />
                    {t('driveBackup.downloadCsv')}
                  </button>

                  {!needsAuth && config.folderId && (
                    <button
                      type="button"
                      disabled={busyRowId === snap.id}
                      onClick={() => void handleUploadSnapshotToDrive(snap)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-blue-50 hover:bg-blue-100 text-[#1677FF] text-[11px] font-bold cursor-pointer"
                    >
                      <CloudUpload className="w-3 h-3" />
                      {t('driveBackup.uploadToDrive')}
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={busyRowId === `restore_${snap.id}`}
                    onClick={() => void handlePrepareRestoreFromSnapshot(snap)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#111216] hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    {t('driveBackup.restoreBtn')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Google Drive Files List */}
      <div className="space-y-2.5">
        <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
          {t('driveBackup.driveFilesTitle')}
        </h3>

        {needsAuth || !config.folderId ? (
          <div className="rounded-2xl bg-white border border-slate-200/90 p-4 text-xs text-slate-500">
            {t('driveBackup.connectToBrowse')}
          </div>
        ) : jsonDriveFiles.length === 0 ? (
          <div className="rounded-2xl bg-white border border-slate-200/90 p-4 text-xs text-slate-500">
            {loadingDriveFiles ? t('common.loading') : t('driveBackup.driveFilesEmpty')}
          </div>
        ) : (
          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {jsonDriveFiles.map((file) => {
              const isJson = /\.json$/i.test(file.name);
              return (
                <div
                  key={file.id}
                  className="rounded-2xl bg-white border border-slate-200/90 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {isJson ? (
                      <FileJson className="w-4 h-4 text-[#1677FF] shrink-0" />
                    ) : (
                      <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-slate-900 truncate">
                          {file.name}
                        </span>
                        {file.parentFolderName && (
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-mono font-semibold text-slate-600">
                            {file.parentFolderName}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {formatTimestamp(file.modifiedTime)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {file.webViewLink && (
                      <a
                        href={file.webViewLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-slate-700 text-[11px] font-semibold"
                      >
                        <ExternalLink className="w-3 h-3" />
                        {t('driveBackup.openInDrive')}
                      </a>
                    )}

                    {isJson && (
                      <button
                        type="button"
                        disabled={busyRowId === `restore_${file.id}`}
                        onClick={() => void handlePrepareRestoreFromDriveFile(file)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-[11px] font-bold cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        {t('driveBackup.restoreBtn')}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Explicit Confirmation Modal: Overwrite Existing Drive Files */}
      {pendingOverwrite && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-3xl border border-slate-200/90 max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {t('driveBackup.overwriteTitle')}
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    {t('driveBackup.overwriteDesc', { date: pendingOverwrite.dateStr })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={confirmingOverwrite}
                onClick={() => setPendingOverwrite(null)}
                aria-label={t('common.close')}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-[#F8F9FB] border border-slate-200/80 p-3.5 space-y-1.5">
              {pendingOverwrite.existingFiles.map((f) => (
                <div key={f.id} className="text-xs font-mono font-semibold text-slate-800 truncate">
                  • {pendingOverwrite.dateStr}/{f.name}
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={confirmingOverwrite}
                onClick={() => setPendingOverwrite(null)}
                className="px-4 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={confirmingOverwrite}
                onClick={() => void handleConfirmOverwrite()}
                className="px-5 py-2 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                {confirmingOverwrite ? t('driveBackup.backingUp') : t('driveBackup.overwriteConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Explicit Confirmation Modal: Restore Workspace Backup */}
      {pendingRestore && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-3xl border border-slate-200/90 max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-50 text-[#1677FF] flex items-center justify-center shrink-0">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {t('driveBackup.restoreTitle')}
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                    {t('driveBackup.restoreDesc', { name: pendingRestore.sourceName })}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={confirmingRestore}
                onClick={() => setPendingRestore(null)}
                aria-label={t('common.close')}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-2xl bg-[#F8F9FB] border border-slate-200/80 p-3">
                <p className="text-[11px] text-slate-500">{t('reset.summaryInvoices')}</p>
                <p className="text-base font-extrabold font-mono text-slate-900 mt-0.5">
                  {pendingRestore.counts.invoices}
                </p>
              </div>
              <div className="rounded-2xl bg-[#F8F9FB] border border-slate-200/80 p-3">
                <p className="text-[11px] text-slate-500">{t('reset.summaryClients')}</p>
                <p className="text-base font-extrabold font-mono text-slate-900 mt-0.5">
                  {pendingRestore.counts.clients}
                </p>
              </div>
              <div className="rounded-2xl bg-[#F8F9FB] border border-slate-200/80 p-3">
                <p className="text-[11px] text-slate-500">{t('reset.summaryProfiles')}</p>
                <p className="text-base font-extrabold font-mono text-slate-900 mt-0.5">
                  {pendingRestore.counts.profiles}
                </p>
              </div>
              <div className="rounded-2xl bg-[#F8F9FB] border border-slate-200/80 p-3">
                <p className="text-[11px] text-slate-500">{t('reset.summaryItems')}</p>
                <p className="text-base font-extrabold font-mono text-slate-900 mt-0.5">
                  {pendingRestore.counts.items}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={confirmingRestore}
                onClick={() => setPendingRestore(null)}
                className="px-4 py-2 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={confirmingRestore}
                onClick={() => void handleConfirmRestore()}
                className="px-5 py-2 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                {confirmingRestore ? t('driveBackup.restoring') : t('driveBackup.restoreConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
