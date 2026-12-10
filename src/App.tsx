import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BadgeCheck,
  CircleDollarSign,
  Coins,
  FilePlus2,
  Plus,
  Rows3,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { getSupabaseAccessToken, supabase } from './lib/supabase';
import {
  AccountingEntryInput,
  ApiClient,
  BulkClientPaymentInput,
  BulkClientPaymentResult,
  createServerDailySnapshot,
  downloadServerDailySnapshot,
  fetchDriveBackupOverview,
  InventoryAdjustmentInput,
  InventoryTransferInput,
  InvoiceInput,
  InvoicePaymentInput,
  markServerSnapshotDriveSynced,
  restoreMobileSessionDetailed,
  runTwoWayWorkspaceSync,
  StaffInput,
  SupabaseClient,
  syncCloudCredentialsToServer,
  SyncDeletedEntry,
  tryCloudServerSession,
  WorkspaceBackupPayload,
} from './lib/dataService';
import {
  clearCachedDriveToken,
  DriveAuthExpiredError,
  getDhakaTodayString,
  getDriveAccessToken,
  signOutGoogleDrive,
  uploadDateBackupToDrive,
} from './lib/googleDriveBackup';
import {
  clearAllOfflineData,
  clearOfflineSessionSnapshot,
  enqueueOfflineOp,
  flushOfflineOutbox,
  getCachedWorkspace,
  getOfflineSessionSnapshot,
  getWorkspaceCacheKey,
  isOfflineNetworkError,
  listOfflineOutbox,
  makeOfflineTempId,
  setCachedWorkspace,
  setOfflineSessionSnapshot,
} from './lib/offlineDb';
import { LanguageProvider, LanguageSwitcher, useLanguage } from './lib/i18n';
import { useWorkspacePresence } from './lib/presence';
import {
  AccountingEntryRecord,
  BusinessProfile,
  CatalogItem,
  ClientPortalStatementPayload,
  ClientRecord,
  CURRENCY_META,
  CurrencyCode,
  DocumentType,
  formatMoney,
  getEffectiveInvoiceStatus,
  getInvoiceBalanceDue,
  getInvoicePaidAmount,
  InventoryMovementRecord,
  InvoiceFilters,
  InvoicePaymentRecord,
  InvoiceRecord,
  InvoiceStatus,
  isInventoryPurchaseAccountingEntry,
  roundCurrency,
  StaffMember,
  TemplateId,
  UserAccount,
} from './types/invoice';
import { ErrorBoundary } from './components/ErrorBoundary';
import { NavSection, Sidebar } from './components/Sidebar';
import { FilterPopover } from './components/FilterPopover';
import { DueCustomerList, DueCustomerRow } from './components/DueCustomerList';
import { InvoiceTable } from './components/InvoiceTable';
import { PrettySelect } from './components/PrettySelect';
import { PaginationBar } from './components/PaginationBar';
import {
  OfflineSyncIndicator,
  PWAInstallButton,
  useOnlineStatus,
} from './components/PWAComponents';
import {
  buildDirectClientPortalUrl,
  buildPublicInvoiceUrl,
  copyTextToClipboard,
  generateClientShareToken,
} from './lib/shareUtils';

const AuthScreen = React.lazy(() =>
  import('./components/AuthScreen').then((m) => ({ default: m.AuthScreen }))
);
const InvoiceBuilderModal = React.lazy(() =>
  import('./components/InvoiceBuilderModal').then((m) => ({ default: m.InvoiceBuilderModal }))
);
const InvoiceDetailsModal = React.lazy(() =>
  import('./components/InvoiceDetailsModal').then((m) => ({ default: m.InvoiceDetailsModal }))
);
const InvoiceShareModal = React.lazy(() =>
  import('./components/InvoiceShareModal').then((m) => ({ default: m.InvoiceShareModal }))
);
const RecordPaymentModal = React.lazy(() =>
  import('./components/PaymentModals').then((m) => ({ default: m.RecordPaymentModal }))
);
const BulkPaymentModal = React.lazy(() =>
  import('./components/PaymentModals').then((m) => ({ default: m.BulkPaymentModal }))
);
const PaymentReceiptModal = React.lazy(() =>
  import('./components/PaymentModals').then((m) => ({ default: m.PaymentReceiptModal }))
);
const ClientStatementModal = React.lazy(() =>
  import('./components/ClientStatementModal').then((m) => ({ default: m.ClientStatementModal }))
);
const PublicInvoicePage = React.lazy(() =>
  import('./components/PublicInvoicePage').then((m) => ({ default: m.PublicInvoicePage }))
);
const ClientPortalView = React.lazy(() =>
  import('./components/ClientPortalView').then((m) => ({ default: m.ClientPortalView }))
);
const ClientFormModal = React.lazy(() =>
  import('./components/EntityModals').then((m) => ({ default: m.ClientFormModal }))
);
const ConfirmDeleteModal = React.lazy(() =>
  import('./components/EntityModals').then((m) => ({ default: m.ConfirmDeleteModal }))
);
const EntityDetailModal = React.lazy(() =>
  import('./components/EntityModals').then((m) => ({ default: m.EntityDetailModal }))
);
const ItemFormModal = React.lazy(() =>
  import('./components/EntityModals').then((m) => ({ default: m.ItemFormModal }))
);
const ProfileFormModal = React.lazy(() =>
  import('./components/EntityModals').then((m) => ({ default: m.ProfileFormModal }))
);
const ClientsView = React.lazy(() =>
  import('./components/DirectoryViews').then((m) => ({ default: m.ClientsView }))
);
const ItemsView = React.lazy(() =>
  import('./components/DirectoryViews').then((m) => ({ default: m.ItemsView }))
);
const ProfilesView = React.lazy(() =>
  import('./components/DirectoryViews').then((m) => ({ default: m.ProfilesView }))
);
const SettingsView = React.lazy(() =>
  import('./components/DirectoryViews').then((m) => ({ default: m.SettingsView }))
);
const TemplatesView = React.lazy(() =>
  import('./components/DirectoryViews').then((m) => ({ default: m.TemplatesView }))
);
const StaffFormModal = React.lazy(() =>
  import('./components/StaffView').then((m) => ({ default: m.StaffFormModal }))
);
const StaffView = React.lazy(() =>
  import('./components/StaffView').then((m) => ({ default: m.StaffView }))
);
const InventoryView = React.lazy(() =>
  import('./components/InventoryView').then((m) => ({ default: m.InventoryView }))
);
const AccountingView = React.lazy(() =>
  import('./components/AccountingView').then((m) => ({ default: m.AccountingView }))
);
const SetupGuideScreen = React.lazy(() =>
  import('./components/SetupGuideScreen').then((m) => ({ default: m.SetupGuideScreen }))
);
import type { ServerSetupStatus } from './components/SetupGuideScreen';

const SETUP_SKIP_SESSION_KEY = 'invoice_maker_skip_setup_guide';
const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;

function toBengaliDigits(val: number): string {
  const digits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return String(val).replace(/[0-9]/g, (d) => digits[Number(d)]);
}

const DEFAULT_FILTERS: InvoiceFilters = {
  status: 'all',
  search: '',
  dateFrom: '',
  dateTo: '',
  timeFrom: '',
  timeTo: '',
  amount: '',
  clientId: '',
};

type DeleteTarget =
  | { kind: 'invoice'; item: InvoiceRecord }
  | { kind: 'client'; item: ClientRecord }
  | { kind: 'profile'; item: BusinessProfile }
  | { kind: 'catalogItem'; item: CatalogItem }
  | { kind: 'staff'; item: StaffMember }
  | { kind: 'inventoryMovement'; item: InventoryMovementRecord }
  | { kind: 'accountingEntry'; item: AccountingEntryRecord }
  | { kind: 'bulkInvoices'; ids: string[] };

type OfflineInvoiceSyncReason = 'create' | 'edit' | 'draft' | 'estimate' | 'deleted';

function roundStockQtyLocal(val: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function applyOptimisticInvoiceStockSync(params: {
  invoiceId: string;
  prevItems: CatalogItem[];
  prevMovements: InventoryMovementRecord[];
  nextDoc: {
    docType: DocumentType;
    status: InvoiceStatus;
    invoiceNumber: string;
    issueDate: string;
    lineItems: Array<{ itemId?: string | null; name: string; quantity: number }>;
  } | null;
  reason: OfflineInvoiceSyncReason;
  actor: UserAccount;
}): { items: CatalogItem[]; movements: InventoryMovementRecord[] } {
  const { invoiceId, prevItems, prevMovements, nextDoc, reason, actor } = params;
  const nowIso = new Date().toISOString();
  const todayYmd = nowIso.slice(0, 10);

  const previouslyDeductedByItem = new Map<string, number>();
  const fallbackRefByItem = new Map<string, string>();
  for (const m of prevMovements) {
    if (m.referenceType !== 'invoice' || m.referenceId !== invoiceId || !m.itemId) continue;
    previouslyDeductedByItem.set(
      m.itemId,
      roundStockQtyLocal((previouslyDeductedByItem.get(m.itemId) || 0) - Number(m.quantityDelta || 0))
    );
    if (m.referenceLabel && !fallbackRefByItem.has(m.itemId)) {
      fallbackRefByItem.set(m.itemId, m.referenceLabel);
    }
  }

  const shouldDeduct = Boolean(nextDoc && nextDoc.docType !== 'estimate' && nextDoc.status !== 'draft');
  const targetByItem = new Map<string, number>();
  if (shouldDeduct && nextDoc) {
    for (const li of nextDoc.lineItems) {
      const iid = typeof li.itemId === 'string' ? li.itemId.trim() : '';
      const qty = Number(li.quantity || 0);
      if (!iid || qty <= 0) continue;
      targetByItem.set(iid, roundStockQtyLocal((targetByItem.get(iid) || 0) + qty));
    }
  }

  const allItemIds = Array.from(new Set([...previouslyDeductedByItem.keys(), ...targetByItem.keys()]));
  if (allItemIds.length === 0) {
    return { items: prevItems, movements: prevMovements };
  }

  const itemByIdMap = new Map(prevItems.map((it) => [it.id, it]));
  const updatedItemMap = new Map<string, CatalogItem>();
  const addedMovs: InventoryMovementRecord[] = [];
  const issueYmd = (nextDoc?.issueDate || '').slice(0, 10) || todayYmd;

  for (const itemId of allItemIds) {
    const prevDeducted = roundStockQtyLocal(previouslyDeductedByItem.get(itemId) || 0);
    const targetQty = roundStockQtyLocal(targetByItem.get(itemId) || 0);
    const diffToDeduct = roundStockQtyLocal(targetQty - prevDeducted);
    if (Math.abs(diffToDeduct) < 0.0001) continue;

    const it = itemByIdMap.get(itemId);
    if (!it) continue;
    if (diffToDeduct > 0 && !it.trackStock) continue;

    const quantityDelta = roundStockQtyLocal(-diffToDeduct);
    const nextQty = roundStockQtyLocal(Number(it.stockQty || 0) + quantityDelta);
    const unitCost = Number(it.costPrice || 0);
    const totalCost = roundCurrency(Math.abs(quantityDelta) * unitCost);
    const movementType = quantityDelta < 0 ? 'sale' : 'return';
    const refLabel = (nextDoc?.invoiceNumber || '').trim() || fallbackRefByItem.get(itemId) || '';
    const movDate = quantityDelta < 0 && Math.abs(prevDeducted) < 0.0001 ? issueYmd : todayYmd;

    let note = `Invoice ${refLabel}`.trim();
    if (quantityDelta < 0) {
      note =
        prevDeducted > 0
          ? `Invoice ${refLabel} Qty Increased (+${diffToDeduct})`.trim()
          : `Invoice ${refLabel}`.trim();
    } else if (reason === 'deleted') {
      note = `Invoice ${refLabel} Deleted (Reversal)`.trim();
    } else if (reason === 'draft') {
      note = `Invoice ${refLabel} Reverted to Draft (Reversal)`.trim();
    } else if (reason === 'estimate') {
      note = `Invoice ${refLabel} Converted to Estimate (Reversal)`.trim();
    } else if (targetQty <= 0) {
      note = `Invoice ${refLabel} Item Removed (Reversal)`.trim();
    } else {
      note = `Invoice ${refLabel} Qty Reduced (-${Math.abs(diffToDeduct)})`.trim();
    }

    updatedItemMap.set(itemId, {
      ...it,
      stockQty: nextQty,
      updatedAt: nowIso,
    });

    addedMovs.push({
      id: makeOfflineTempId('mov'),
      itemId,
      itemName: it.name,
      movementType,
      quantityDelta,
      unitCost,
      totalCost,
      balanceAfter: nextQty,
      referenceType: 'invoice',
      referenceId: invoiceId,
      referenceLabel: refLabel,
      note,
      movementDate: movDate,
      createdByUserId: actor.id,
      createdByName: actor.name,
      createdAt: nowIso,
    });
  }

  if (addedMovs.length === 0) {
    return { items: prevItems, movements: prevMovements };
  }

  const nextItems = prevItems.map((it) => updatedItemMap.get(it.id) || it);
  const nextMovements = [...addedMovs, ...prevMovements].sort(
    (a, b) =>
      (b.movementDate || '').localeCompare(a.movementDate || '') ||
      (b.createdAt || '').localeCompare(a.createdAt || '')
  );
  return { items: nextItems, movements: nextMovements };
}

function InvoiceWorkspace({
  onClientPortalLogin,
}: {
  onClientPortalLogin: (token: string, statement: ClientPortalStatementPayload) => void;
}) {
  const { lang, t, stripedRows, setStripedRows } = useLanguage();
  const [user, setUser] = useState<UserAccount | null>(null);
  const [mobileToken, setMobileToken] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      const hash = window.location.hash || '';
      const params = new URLSearchParams(window.location.search || '');
      return hash.includes('type=recovery') || params.get('type') === 'recovery';
    } catch {
      return false;
    }
  });
  const passwordRecoveryRef = useRef(passwordRecoveryMode);
  passwordRecoveryRef.current = passwordRecoveryMode;

  const [setupStatus, setSetupStatus] = useState<ServerSetupStatus | null>(null);
  const [setupStatusLoaded, setSetupStatusLoaded] = useState(false);
  const [setupSkipped, setSetupSkipped] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem(SETUP_SKIP_SESSION_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [setupGuideManualOpen, setSetupGuideManualOpen] = useState(false);

  const fetchServerSetupStatus = useCallback(async (refresh = false): Promise<ServerSetupStatus | null> => {
    try {
      const res = await fetch(refresh ? '/api/setup-status?refresh=1' : '/api/setup-status', {
        cache: 'no-store',
      });
      if (!res.ok) return null;
      const data = (await res.json()) as ServerSetupStatus;
      setSetupStatus(data);
      return data;
    } catch {
      return null;
    } finally {
      setSetupStatusLoaded(true);
    }
  }, []);

  useEffect(() => {
    void fetchServerSetupStatus(false);
  }, [fetchServerSetupStatus]);

  const handleContinueFromSetupGuide = useCallback(() => {
    setSetupGuideManualOpen(false);
    setSetupSkipped(true);
    try {
      window.sessionStorage.setItem(SETUP_SKIP_SESSION_KEY, '1');
    } catch {
      // ignore storage errors
    }
  }, []);

  const [activeNav, setActiveNav] = useState<NavSection>('home');
  const [displayCurrency, setDisplayCurrency] = useState<CurrencyCode>('BDT');
  const [loadingData, setLoadingData] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [presenceSyncVersion, setPresenceSyncVersion] = useState(0);

  const [profiles, setProfiles] = useState<BusinessProfile[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [inventoryMovements, setInventoryMovements] = useState<InventoryMovementRecord[]>([]);
  const [accountingEntries, setAccountingEntries] = useState<AccountingEntryRecord[]>([]);

  const profileById = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const clientById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const invoiceById = useMemo(() => new Map(invoices.map((inv) => [inv.id, inv])), [invoices]);

  const profilesRef = useRef(profiles);
  profilesRef.current = profiles;
  const clientsRef = useRef(clients);
  clientsRef.current = clients;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const invoicesRef = useRef(invoices);
  invoicesRef.current = invoices;
  const staffRef = useRef(staff);
  staffRef.current = staff;
  const inventoryMovementsRef = useRef(inventoryMovements);
  inventoryMovementsRef.current = inventoryMovements;
  const accountingEntriesRef = useRef(accountingEntries);
  accountingEntriesRef.current = accountingEntries;

  const serverSyncedAtRef = useRef<string | null>(null);
  const hasOlderRecordsRef = useRef(false);
  const backgroundArchiveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deltaHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [filters, setFilters] = useState<InvoiceFilters>(DEFAULT_FILTERS);
  const [invoicePage, setInvoicePage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(10);
  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<string[]>([]);

  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<InvoiceRecord | null>(null);
  const [builderDocType, setBuilderDocType] = useState<DocumentType>('invoice');
  const [viewingInvoiceId, setViewingInvoiceId] = useState<string | null>(null);
  const [sharingInvoice, setSharingInvoice] = useState<InvoiceRecord | null>(null);
  const [collectingInvoiceId, setCollectingInvoiceId] = useState<string | null>(null);
  const [collectingBulkClientId, setCollectingBulkClientId] = useState<string | null>(null);
  const [viewingReceipt, setViewingReceipt] = useState<{
    invoiceId: string;
    payment: InvoicePaymentRecord;
    fallbackInvoice?: InvoiceRecord;
  } | null>(null);
  const [statementClientId, setStatementClientId] = useState<string | null>(null);

  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<ClientRecord | null>(null);

  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [editingProfile, setEditingProfile] = useState<BusinessProfile | null>(null);

  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<CatalogItem | null>(null);

  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);

  const [entityDetail, setEntityDetail] = useState<{
    title: string;
    fields: { label: string; value: string; mono?: boolean }[];
    relatedInvoices?: InvoiceRecord[];
    whatsappUrl?: string;
  } | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone?: 'info' | 'error' } | null>(null);
  const isOnline = useOnlineStatus();
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [syncingOfflineQueue, setSyncingOfflineQueue] = useState(false);

  const showToast = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    setToast({ text, tone });
  }, []);

  const handleCopyInvoiceLink = useCallback(
    async (inv: InvoiceRecord) => {
      if (!inv.shareToken) return;
      const ok = await copyTextToClipboard(buildPublicInvoiceUrl(inv.shareToken));
      if (ok) {
        showToast(t('share.linkCopied'));
      }
    },
    [showToast, t]
  );

  const handleResetClientPortalLink = async (
    client: ClientRecord
  ): Promise<ClientRecord | null> => {
    if (!user) return null;
    try {
      const updated =
        user.authMode === 'mobile'
          ? await apiClient.resetClientPortalToken(client.id)
          : await supabaseClient.resetClientPortalToken(client.id);
      const nextClients = clients.map((c) => (c.id === client.id ? updated : c));
      setClients(nextClients);
      persistWorkspaceCache(user, { clients: nextClients });
      void triggerBackgroundSync(user);
      const url = buildDirectClientPortalUrl(updated.portalToken);
      if (url) {
        await copyTextToClipboard(url);
      }
      showToast(t('clients.directLinkResetSuccess'));
      return updated;
    } catch (err: any) {
      showToast(err?.message || 'Failed to reset direct portal link.', 'error');
      return null;
    }
  };

  const handleCopyClientDirectPortalLink = async (client: ClientRecord) => {
    if (client.portalToken) {
      const url = buildDirectClientPortalUrl(client.portalToken);
      if (url) {
        await copyTextToClipboard(url);
        showToast(t('clients.directLinkCopied', { name: client.name }));
        return;
      }
    }
    // Auto-generate and persist a portal token if this older client doesn't have one yet
    const updated = await handleResetClientPortalLink(client);
    if (updated?.portalToken) {
      const url = buildDirectClientPortalUrl(updated.portalToken);
      if (url) {
        await copyTextToClipboard(url);
      }
    }
  };

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  const apiClient = useMemo(() => new ApiClient(mobileToken), [mobileToken]);
  const supabaseClient = useMemo(() => new SupabaseClient(), []);
  const userRef = useRef<UserAccount | null>(null);
  userRef.current = user;
  const enteringCloudPromiseRef = useRef<Promise<void> | null>(null);
  const loggingOutRef = useRef(false);
  const flushingOutboxRef = useRef(false);

  useEffect(() => {
    if (user) {
      void setOfflineSessionSnapshot(user);
    }
  }, [user]);

  const redirectToHome = useCallback(() => {
    setActiveNav('home');
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.replaceState(null, '', '/');
    }
  }, []);

  const enterSupabaseWorkspace = useCallback(
    async (
      accessToken: string,
      sessionUser?: { id: string; email?: string | null; user_metadata?: Record<string, any> } | null
    ) => {
      if (loggingOutRef.current) return;
      if (enteringCloudPromiseRef.current) {
        return enteringCloudPromiseRef.current;
      }

      const task = (async () => {
        try {
          await new ApiClient(null).logout().catch(() => {});

          let serverMatch: Awaited<ReturnType<typeof tryCloudServerSession>> | null = null;
          if (accessToken) {
            serverMatch = await tryCloudServerSession(accessToken);
            if (serverMatch.disabledError) {
              await supabase.auth.signOut().catch(() => {});
              supabaseClient.resetWorkspaceContext();
              throw new Error(serverMatch.disabledError);
            }
            if (serverMatch.matched && serverMatch.user && serverMatch.user.role !== 'owner') {
              await supabase.auth.signOut().catch(() => {});
              supabaseClient.resetWorkspaceContext();
              setMobileToken(serverMatch.token || null);
              setUser(serverMatch.user);
              setDisplayCurrency(serverMatch.user.defaultCurrency);
              redirectToHome();
              showToast(t('toast.welcome', { name: serverMatch.user.name }));
              return;
            }
          }

          let sbProfile: UserAccount;
          try {
            sbProfile = await supabaseClient.ensureUserProfile(sessionUser, {
              allowCreateOwner: Boolean(serverMatch?.matched && serverMatch.user?.role === 'owner'),
            });
          } catch (profileErr: any) {
            const msg = String(profileErr?.message || '');
            const isMissingSchema =
              msg.includes('Supabase database tables are not created yet') ||
              msg.includes('PGRST205');
            if (isMissingSchema && serverMatch?.matched && serverMatch.user) {
              setMobileToken(serverMatch.token || null);
              setUser(serverMatch.user);
              setDisplayCurrency(serverMatch.user.defaultCurrency);
              redirectToHome();
              showToast(t('toast.welcome', { name: serverMatch.user.name }));
              return;
            }
            await supabase.auth.signOut().catch(() => {});
            supabaseClient.resetWorkspaceContext();
            throw profileErr;
          }

          // Active Supabase staff member enters the Owner's cloud workspace
          if (sbProfile.role !== 'owner') {
            setMobileToken(null);
            setUser(sbProfile);
            setDisplayCurrency(sbProfile.defaultCurrency);
            redirectToHome();
            if (accessToken) {
              void runTwoWayWorkspaceSync(accessToken, supabaseClient, sbProfile)
                .then((res) => {
                  if (res.ok && res.linked) {
                    setLastSyncedAt(new Date().toLocaleTimeString());
                    setPresenceSyncVersion((v) => v + 1);
                    if (res.pulledToCloud > 0 || res.deletedFromCloud > 0) {
                      void refreshDataRef.current();
                    }
                  }
                })
                .catch(() => {});
            }
            showToast(t('toast.welcome', { name: sbProfile.name }));
            return;
          }

          // Sole Owner Cloud workspace
          setMobileToken(null);
          setUser(sbProfile);
          setDisplayCurrency(sbProfile.defaultCurrency);
          redirectToHome();
          showToast(t('toast.welcome', { name: sbProfile.name }));

          if (accessToken) {
            void runTwoWayWorkspaceSync(accessToken, supabaseClient, sbProfile)
              .then((syncRes) => {
                if (syncRes.ok && syncRes.linked) {
                  setLastSyncedAt(new Date().toLocaleTimeString());
                  setPresenceSyncVersion((v) => v + 1);
                  if (syncRes.pulledToCloud > 0 || syncRes.deletedFromCloud > 0) {
                    void refreshDataRef.current();
                  }
                }
              })
              .catch(() => {
                // Proceed seamlessly in Supabase Cloud even if Express server is offline
              });
          }
        } finally {
          enteringCloudPromiseRef.current = null;
        }
      })();

      enteringCloudPromiseRef.current = task;
      return task;
    },
    [supabaseClient, redirectToHome, showToast, t]
  );

  const enterSupabaseWorkspaceRef = useRef(enterSupabaseWorkspace);
  enterSupabaseWorkspaceRef.current = enterSupabaseWorkspace;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    let active = true;

    const bootstrapSession = async () => {
      try {
        const [mobileRes, sessionRes] = await Promise.all([
          restoreMobileSessionDetailed().catch(() => ({ status: 'offline' as const })),
          supabase.auth.getSession().catch(() => ({ data: { session: null } })),
        ]);

        if (!active) return;

        const sbSession = sessionRes.data?.session || null;
        let pendingLink = false;
        try {
          pendingLink = window.sessionStorage.getItem('invoice_maker_pending_cloud_link') === '1';
        } catch {
          pendingLink = false;
        }

        if (passwordRecoveryRef.current) {
          return;
        }

        if (mobileRes.status === 'ok') {
          const mobileUser = mobileRes.user;
          setUser(mobileUser);
          setDisplayCurrency(mobileUser.defaultCurrency);
          void setOfflineSessionSnapshot(mobileUser);

          if (pendingLink && sbSession?.access_token && mobileUser.role === 'owner') {
            try {
              window.sessionStorage.removeItem('invoice_maker_pending_cloud_link');
            } catch {
              // ignore
            }
            try {
              const client = new ApiClient(null);
              const updatedUser = await client.linkCloudAccount(sbSession.access_token);
              if (active) {
                setUser(updatedUser);
                await supabaseClient.ensureUserProfile(undefined, { allowCreateOwner: true });
                const syncRes = await runTwoWayWorkspaceSync(
                  sbSession.access_token,
                  supabaseClient,
                  updatedUser
                );
                setLastSyncedAt(new Date().toLocaleTimeString());
                setPresenceSyncVersion((v) => v + 1);
                const totalSynced =
                  (syncRes.pushedToServer || 0) +
                  (syncRes.pulledToCloud || 0) +
                  (syncRes.deletedFromCloud || 0);
                showToastRef.current(tRef.current('toast.googleLinked', { count: totalSynced }));
              }
            } catch (err: any) {
              if (active) {
                showToastRef.current(
                  err?.message || 'Unable to link Supabase Cloud account.',
                  'error'
                );
              }
            }
          }
        } else if (sbSession?.user) {
          try {
            const srv = sbSession.access_token
              ? await tryCloudServerSession(sbSession.access_token)
              : null;
            if (srv?.disabledError) {
              await supabase.auth.signOut().catch(() => {});
              supabaseClient.resetWorkspaceContext();
              void clearOfflineSessionSnapshot();
              return;
            }
            if (srv?.matched && srv.user && srv.user.role !== 'owner') {
              await supabase.auth.signOut().catch(() => {});
              supabaseClient.resetWorkspaceContext();
              if (active) {
                setMobileToken(srv.token || null);
                setUser(srv.user);
                setDisplayCurrency(srv.user.defaultCurrency);
              }
              return;
            }

            let profile: UserAccount;
            try {
              profile = await supabaseClient.ensureUserProfile(sbSession.user, {
                allowCreateOwner: Boolean(srv?.matched && srv.user?.role === 'owner'),
              });
            } catch (profileErr: any) {
              const msg = String(profileErr?.message || '');
              const isMissingSchema =
                msg.includes('Supabase database tables are not created yet') ||
                msg.includes('PGRST205');
              if (isMissingSchema && srv?.matched && srv.user && active) {
                setMobileToken(srv.token || null);
                setUser(srv.user);
                setDisplayCurrency(srv.user.defaultCurrency);
                return;
              }
              await supabase.auth.signOut().catch(() => {});
              supabaseClient.resetWorkspaceContext();
              void clearOfflineSessionSnapshot();
              throw profileErr;
            }
            if (active) {
              setUser(profile);
              setDisplayCurrency(profile.defaultCurrency);
              runTwoWayWorkspaceSync(sbSession.access_token, supabaseClient, profile)
                .then((res) => {
                  if (active && res.ok && res.linked) {
                    setLastSyncedAt(new Date().toLocaleTimeString());
                    setPresenceSyncVersion((v) => v + 1);
                  }
                })
                .catch(() => {});
            }
          } catch (err) {
            console.error('Failed to sync Supabase profile:', err);
          }
        } else if (mobileRes.status === 'unauthenticated') {
          void clearOfflineSessionSnapshot();
        } else if (mobileRes.status === 'offline') {
          const cachedUser = await getOfflineSessionSnapshot();
          if (cachedUser && active) {
            setUser(cachedUser);
            setDisplayCurrency(cachedUser.defaultCurrency);
          }
        }
      } finally {
        if (active) {
          setAuthReady(true);
        }
      }
    };

    void bootstrapSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active || loggingOutRef.current) return;
      if (event === 'PASSWORD_RECOVERY') {
        passwordRecoveryRef.current = true;
        setPasswordRecoveryMode(true);
        setUser(null);
        setAuthReady(true);
        return;
      }
      if (event === 'SIGNED_OUT' && userRef.current?.authMode === 'supabase') {
        supabaseClient.resetWorkspaceContext();
        setUser(null);
        return;
      }
      if (
        event === 'SIGNED_IN' &&
        session?.access_token &&
        !userRef.current &&
        !passwordRecoveryRef.current
      ) {
        const token = session.access_token;
        const sbUser = session.user;
        // Defer outside Supabase's onAuthStateChange callback so its internal auth lock is released first
        setTimeout(() => {
          if (
            !active ||
            loggingOutRef.current ||
            passwordRecoveryRef.current ||
            userRef.current ||
            enteringCloudPromiseRef.current
          ) {
            return;
          }
          void enterSupabaseWorkspaceRef.current(token, sbUser).catch((err: any) => {
            showToastRef.current(err?.message || 'Cloud sign-in failed.', 'error');
          });
        }, 0);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [supabaseClient]);

  const persistWorkspaceCache = useCallback(
    (
      targetUser: UserAccount,
      next: {
        profiles?: BusinessProfile[];
        clients?: ClientRecord[];
        items?: CatalogItem[];
        invoices?: InvoiceRecord[];
        staff?: StaffMember[];
        inventoryMovements?: InventoryMovementRecord[];
        accountingEntries?: AccountingEntryRecord[];
        serverSyncedAt?: string;
        hasOlderRecords?: boolean;
      }
    ) => {
      const cacheKey = getWorkspaceCacheKey(targetUser);
      void setCachedWorkspace({
        key: cacheKey,
        profiles: next.profiles ?? profilesRef.current,
        clients: next.clients ?? clientsRef.current,
        items: next.items ?? itemsRef.current,
        invoices: next.invoices ?? invoicesRef.current,
        staff: next.staff ?? staffRef.current,
        inventoryMovements: next.inventoryMovements ?? inventoryMovementsRef.current,
        accountingEntries: next.accountingEntries ?? accountingEntriesRef.current,
        serverSyncedAt: next.serverSyncedAt ?? serverSyncedAtRef.current ?? undefined,
        hasOlderRecords:
          next.hasOlderRecords !== undefined ? next.hasOlderRecords : hasOlderRecordsRef.current,
      });
    },
    []
  );

  const mergeDeltaRecords = useCallback(
    <T extends { id: string; createdAt?: string; updatedAt?: string }>(
      current: T[],
      upserts: T[],
      deletedAtById: Map<string, number> | undefined,
      sortFn: (a: T, b: T) => number
    ): T[] => {
      if (upserts.length === 0 && (!deletedAtById || deletedAtById.size === 0)) {
        return current;
      }
      const merged = new Map<string, T>();
      for (const item of current) {
        const delMs = deletedAtById?.get(item.id);
        if (delMs !== undefined) {
          const itemMs = Date.parse(item.updatedAt || item.createdAt || '') || 0;
          if (delMs >= itemMs) continue;
        }
        merged.set(item.id, item);
      }
      for (const item of upserts) {
        const delMs = deletedAtById?.get(item.id);
        if (delMs !== undefined) {
          const itemMs = Date.parse(item.updatedAt || item.createdAt || '') || 0;
          if (delMs > itemMs) continue;
        }
        merged.set(item.id, item);
      }
      return Array.from(merged.values()).sort(sortFn);
    },
    []
  );

  const syncOfflineQueueNow = useCallback(
    async (silent = false) => {
      const cur = userRef.current;
      if (!cur || flushingOutboxRef.current) return 0;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;
      const cacheKey = getWorkspaceCacheKey(cur);
      flushingOutboxRef.current = true;
      setSyncingOfflineQueue(true);
      try {
        const res = await flushOfflineOutbox({
          workspaceKey: cacheKey,
          authMode: cur.authMode,
          apiClient,
          supabaseClient,
        });
        setPendingSyncCount(res.remaining);
        if (res.failedMessage) {
          showToastRef.current(res.failedMessage, 'error');
        } else if (res.synced > 0 && !silent) {
          showToastRef.current(tRef.current('pwa.syncedSuccess', { count: res.synced }));
        }
        return res.synced;
      } finally {
        flushingOutboxRef.current = false;
        setSyncingOfflineQueue(false);
      }
    },
    [apiClient, supabaseClient]
  );

  const refreshData = useCallback(
    async (forceFull = false) => {
      const cur = userRef.current;
      if (!cur) return;
      const cacheKey = getWorkspaceCacheKey(cur);

      // 1. Instant local IndexedDB hydration (zero blank wait on reload / offline)
      let hasCachedSnapshot = false;
      const canSeeAccounting = cur.role === 'owner' || cur.role === 'manager';
      const cached = await getCachedWorkspace(cacheKey);
      if (cached && userRef.current?.id === cur.id) {
        hasCachedSnapshot = true;
        if (cached.serverSyncedAt && !serverSyncedAtRef.current) {
          serverSyncedAtRef.current = cached.serverSyncedAt;
        }
        if (cached.hasOlderRecords && !hasOlderRecordsRef.current) {
          hasOlderRecordsRef.current = true;
        }
        if (
          profilesRef.current.length === 0 &&
          clientsRef.current.length === 0 &&
          invoicesRef.current.length === 0
        ) {
          setProfiles(cached.profiles);
          setClients(cached.clients);
          setItems(cached.items);
          setInvoices(cached.invoices);
          setStaff(cur.role === 'owner' ? cached.staff : []);
          setInventoryMovements(cached.inventoryMovements || []);
          setAccountingEntries(canSeeAccounting ? cached.accountingEntries || [] : []);
        }
      }

      const pendingBefore = await listOfflineOutbox(cacheKey);
      setPendingSyncCount(pendingBefore.length);

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setLoadingData(false);
        return;
      }

      if (!hasCachedSnapshot && invoicesRef.current.length === 0) {
        setLoadingData(true);
      }

      try {
        // 2. Flush any queued offline mutations before pulling fresh state
        if (pendingBefore.length > 0) {
          await syncOfflineQueueNow(false);
        }

        // 3. Revalidate from server / cloud
        if (cur.authMode === 'mobile') {
          const effectiveSince = !forceFull
            ? serverSyncedAtRef.current || cached?.serverSyncedAt || null
            : null;
          const sinceMs = effectiveSince ? Date.parse(effectiveSince) : NaN;
          const canTryDelta =
            Boolean(effectiveSince) &&
            Number.isFinite(sinceMs) &&
            Date.now() - sinceMs < 7 * 86_400_000 &&
            !hasOlderRecordsRef.current;

          if (canTryDelta && effectiveSince) {
            const delta = await apiClient.loadWorkspaceDelta(effectiveSince);
            if (!delta.fullRefreshRequired && userRef.current?.id === cur.id) {
              const tombstonesByType = new Map<string, Map<string, number>>();
              for (const t of delta.tombstones) {
                let m = tombstonesByType.get(t.entityType);
                if (!m) {
                  m = new Map();
                  tombstonesByType.set(t.entityType, m);
                }
                const delMs = Date.parse(t.deletedAt || '') || Date.now();
                m.set(t.entityId, delMs);
              }
              const hasChanges =
                delta.profiles.length > 0 ||
                delta.clients.length > 0 ||
                delta.items.length > 0 ||
                delta.invoices.length > 0 ||
                delta.inventoryMovements.length > 0 ||
                delta.accountingEntries.length > 0 ||
                delta.staff.length > 0 ||
                delta.tombstones.length > 0;

              serverSyncedAtRef.current = delta.serverTime;

              if (hasChanges) {
                const byCreatedDesc = <T extends { createdAt?: string }>(a: T, b: T) =>
                  (b.createdAt || '').localeCompare(a.createdAt || '');
                const byInvoiceDesc = (a: InvoiceRecord, b: InvoiceRecord) =>
                  (b.issueDate || '').localeCompare(a.issueDate || '') ||
                  (b.createdAt || '').localeCompare(a.createdAt || '');
                const byMovementDesc = (
                  a: InventoryMovementRecord,
                  b: InventoryMovementRecord
                ) =>
                  (b.movementDate || '').localeCompare(a.movementDate || '') ||
                  (b.createdAt || '').localeCompare(a.createdAt || '');
                const byAccountingDesc = (
                  a: AccountingEntryRecord,
                  b: AccountingEntryRecord
                ) =>
                  (b.entryDate || '').localeCompare(a.entryDate || '') ||
                  (b.createdAt || '').localeCompare(a.createdAt || '');

                const nextProfiles = mergeDeltaRecords(
                  profilesRef.current,
                  delta.profiles,
                  tombstonesByType.get('profile'),
                  byCreatedDesc
                );
                const nextClients = mergeDeltaRecords(
                  clientsRef.current,
                  delta.clients,
                  tombstonesByType.get('client'),
                  byCreatedDesc
                );
                const nextItems = mergeDeltaRecords(
                  itemsRef.current,
                  delta.items,
                  tombstonesByType.get('item'),
                  byCreatedDesc
                );
                const nextInvoices = mergeDeltaRecords(
                  invoicesRef.current,
                  delta.invoices,
                  tombstonesByType.get('invoice'),
                  byInvoiceDesc
                );
                const nextMovements = mergeDeltaRecords(
                  inventoryMovementsRef.current,
                  delta.inventoryMovements,
                  tombstonesByType.get('inventory_movement'),
                  byMovementDesc
                );
                const nextAccounting = canSeeAccounting
                  ? mergeDeltaRecords(
                      accountingEntriesRef.current,
                      delta.accountingEntries,
                      tombstonesByType.get('accounting_entry'),
                      byAccountingDesc
                    )
                  : [];
                const nextStaff =
                  cur.role === 'owner'
                    ? mergeDeltaRecords(
                        staffRef.current,
                        delta.staff,
                        tombstonesByType.get('staff'),
                        byCreatedDesc
                      )
                    : [];

                setProfiles(nextProfiles);
                setClients(nextClients);
                setItems(nextItems);
                setInvoices(nextInvoices);
                setInventoryMovements(nextMovements);
                setAccountingEntries(nextAccounting);
                setStaff(nextStaff);
                void setCachedWorkspace({
                  key: cacheKey,
                  profiles: nextProfiles,
                  clients: nextClients,
                  items: nextItems,
                  invoices: nextInvoices,
                  staff: nextStaff,
                  inventoryMovements: nextMovements,
                  accountingEntries: nextAccounting,
                  serverSyncedAt: delta.serverTime,
                  hasOlderRecords: hasOlderRecordsRef.current,
                });
              } else {
                persistWorkspaceCache(cur, { serverSyncedAt: delta.serverTime });
              }
              return;
            }
          }

          // Initial fast windowed load (180 days + all unpaid/partial/draft) or forced full reload
          const useWindow = !forceFull && !hasCachedSnapshot && invoicesRef.current.length === 0;
          const init = await apiClient.loadWorkspaceInit(useWindow ? 180 : undefined);
          if (userRef.current?.id !== cur.id) return;

          serverSyncedAtRef.current = init.serverTime;
          hasOlderRecordsRef.current = Boolean(init.hasOlderRecords);

          setProfiles(init.profiles);
          setClients(init.clients);
          setItems(init.items);
          setInvoices(init.invoices);
          const nextStaff = cur.role === 'owner' ? init.staff : [];
          const nextAccounting = canSeeAccounting ? init.accountingEntries : [];
          setStaff(nextStaff);
          setInventoryMovements(init.inventoryMovements);
          setAccountingEntries(nextAccounting);
          void setCachedWorkspace({
            key: cacheKey,
            profiles: init.profiles,
            clients: init.clients,
            items: init.items,
            invoices: init.invoices,
            staff: nextStaff,
            inventoryMovements: init.inventoryMovements,
            accountingEntries: nextAccounting,
            serverSyncedAt: init.serverTime,
            hasOlderRecords: init.hasOlderRecords,
          });

          // Silently hydrate archived records (>180 days settled) after first paint
          if (init.hasOlderRecords) {
            if (backgroundArchiveTimerRef.current) {
              clearTimeout(backgroundArchiveTimerRef.current);
            }
            backgroundArchiveTimerRef.current = setTimeout(() => {
              backgroundArchiveTimerRef.current = null;
              if (userRef.current?.id !== cur.id) return;
              void refreshDataRef.current(true);
            }, 800);
          }
          return;
        }

        const [data, staffList] = await Promise.all([
          supabaseClient.loadAll(),
          cur.role === 'owner'
            ? supabaseClient.listStaff().catch(() => [] as StaffMember[])
            : Promise.resolve([] as StaffMember[]),
        ]);
        const nextAccounting = canSeeAccounting ? data.accountingEntries : [];
        setProfiles(data.profiles);
        setClients(data.clients);
        setItems(data.items);
        setInvoices(data.invoices);
        setStaff(staffList);
        setInventoryMovements(data.inventoryMovements);
        setAccountingEntries(nextAccounting);
        void setCachedWorkspace({
          key: cacheKey,
          profiles: data.profiles,
          clients: data.clients,
          items: data.items,
          invoices: data.invoices,
          staff: staffList,
          inventoryMovements: data.inventoryMovements,
          accountingEntries: nextAccounting,
        });
      } catch (err: any) {
        if (!isOfflineNetworkError(err) || !hasCachedSnapshot) {
          showToast(err?.message || 'Failed to load workspace data.', 'error');
        }
      } finally {
        setLoadingData(false);
      }
    },
    [apiClient, supabaseClient, showToast, syncOfflineQueueNow, mergeDeltaRecords, persistWorkspaceCache]
  );

  useEffect(() => {
    if (!isOnline || !user || pendingSyncCount === 0) return;
    void refreshData();
  }, [isOnline, user, pendingSyncCount, refreshData]);

  const refreshDataRef = useRef(refreshData);
  refreshDataRef.current = refreshData;

  const userSessionKey = user
    ? `${user.authMode}:${user.id}:${user.workspaceOwnerId || ''}`
    : '';

  useEffect(() => {
    serverSyncedAtRef.current = null;
    hasOlderRecordsRef.current = false;
    if (backgroundArchiveTimerRef.current) {
      clearTimeout(backgroundArchiveTimerRef.current);
      backgroundArchiveTimerRef.current = null;
    }
    if (deltaHintTimerRef.current) {
      clearTimeout(deltaHintTimerRef.current);
      deltaHintTimerRef.current = null;
    }
    if (userSessionKey) {
      void refreshDataRef.current();
    }
  }, [userSessionKey]);

  const handleWorkspaceDeltaHint = useCallback(() => {
    const cur = userRef.current;
    if (!cur || cur.authMode !== 'mobile') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    if (deltaHintTimerRef.current) {
      clearTimeout(deltaHintTimerRef.current);
    }
    deltaHintTimerRef.current = setTimeout(() => {
      deltaHintTimerRef.current = null;
      void refreshDataRef.current(false);
    }, 350);
  }, []);

  const { onlineMembers, notifyPresenceLogout } = useWorkspacePresence(
    user,
    mobileToken,
    presenceSyncVersion,
    handleWorkspaceDeltaHint
  );

  const triggerBackgroundSync = useCallback(
    async (targetUser: UserAccount, pendingDeletes: SyncDeletedEntry[] = []) => {
      const accessToken = await getSupabaseAccessToken();
      if (!accessToken) return;
      try {
        if (targetUser.authMode === 'mobile') {
          await supabaseClient.ensureUserProfile(undefined, { allowCreateOwner: true });
        }
        const res = await runTwoWayWorkspaceSync(
          accessToken,
          supabaseClient,
          targetUser,
          pendingDeletes
        );
        if (res.ok && res.linked) {
          setLastSyncedAt(new Date().toLocaleTimeString());
          setPresenceSyncVersion((v) => v + 1);
          if (res.pulledToCloud > 0 || res.deletedFromCloud > 0) {
            void refreshData();
          }
        }
      } catch {
        // Non-blocking background sync: never disrupt primary action if offline
      }
    },
    [supabaseClient, refreshData]
  );

  const driveAutoSyncRunningRef = useRef(false);
  const runDrivePendingAutoSync = useCallback(async () => {
    const cur = userRef.current;
    if (!cur || cur.role !== 'owner' || !isOnline || driveAutoSyncRunningRef.current) return;
    const token = getDriveAccessToken();
    if (!token) return;

    driveAutoSyncRunningRef.current = true;
    try {
      const activeMobileToken = cur.authMode === 'mobile' ? mobileToken : null;
      const overview = await fetchDriveBackupOverview(activeMobileToken);
      if (!overview.config.enabled || !overview.config.folderId) return;

      const todayStr = getDhakaTodayString();
      const hasTodaySnap = overview.snapshots.some((s) => s.backupDate === todayStr);
      if (!hasTodaySnap) {
        await createServerDailySnapshot(activeMobileToken, { backupDate: todayStr });
      }

      const refreshed = await fetchDriveBackupOverview(activeMobileToken);
      const pending = refreshed.snapshots
        .filter((s) => !s.driveSyncedAt)
        .slice()
        .sort((a, b) => a.backupDate.localeCompare(b.backupDate));

      for (const snap of pending) {
        const activeToken = getDriveAccessToken();
        if (!activeToken) break;
        const downloaded = await downloadServerDailySnapshot(activeMobileToken, snap.id);
        const outcome = await uploadDateBackupToDrive({
          accessToken: activeToken,
          rootFolderId: refreshed.config.folderId,
          dateStr: snap.backupDate,
          payload: downloaded.payload,
          allowOverwrite: false,
        });
        if (outcome.status === 'uploaded') {
          await markServerSnapshotDriveSynced(activeMobileToken, snap.id);
        }
      }
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        clearCachedDriveToken();
      }
    } finally {
      driveAutoSyncRunningRef.current = false;
    }
  }, [isOnline, mobileToken]);

  useEffect(() => {
    if (!user || user.role !== 'owner' || !isOnline) return;
    let lastCheckedDhakaDate = getDhakaTodayString();
    const initialTimer = window.setTimeout(() => {
      void runDrivePendingAutoSync();
    }, 3000);
    const interval = window.setInterval(() => {
      const currentDhakaDate = getDhakaTodayString();
      if (currentDhakaDate !== lastCheckedDhakaDate) {
        lastCheckedDhakaDate = currentDhakaDate;
        void runDrivePendingAutoSync();
      } else if (getDriveAccessToken()) {
        void runDrivePendingAutoSync();
      }
    }, 60 * 1000);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [user, isOnline, runDrivePendingAutoSync]);

  const handleLinkCloudAccount = async (opts: {
    method: 'email';
    email?: string;
    password?: string;
    isSignUp?: boolean;
  }): Promise<{ needsConfirmation?: boolean } | void> => {
    if (!user || user.role !== 'owner') return;
    setSyncing(true);
    try {
      const cleanEmail = (opts.email || '').trim().toLowerCase();
      const pw = opts.password || '';
      let accessToken = '';

      if (opts.isSignUp) {
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password: pw,
          options: {
            data: { full_name: user.name },
          },
        });
        if (error) throw new Error(error.message);
        if (data.user && !data.session) {
          return { needsConfirmation: true };
        }
        accessToken = data.session?.access_token || '';
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password: pw,
        });
        if (error) throw new Error(error.message);
        accessToken = data.session?.access_token || '';
      }

      if (!accessToken) {
        accessToken = await getSupabaseAccessToken();
      }
      if (!accessToken) throw new Error('Unable to acquire Supabase session token.');

      const updatedUser = await apiClient.linkCloudAccount(accessToken);
      setUser(updatedUser);

      // Prepare Supabase Cloud Owner profile & merge both workspaces deterministically
      await supabaseClient.ensureUserProfile(undefined, { allowCreateOwner: true });
      const syncRes = await runTwoWayWorkspaceSync(accessToken, supabaseClient, updatedUser);
      await refreshData();
      setLastSyncedAt(new Date().toLocaleTimeString());
      setPresenceSyncVersion((v) => v + 1);
      const totalSynced =
        (syncRes.pushedToServer || 0) +
        (syncRes.pulledToCloud || 0) +
        (syncRes.deletedFromCloud || 0);
      showToast(t('toast.googleLinked', { count: totalSynced }));
    } finally {
      setSyncing(false);
    }
  };

  const handleSyncNow = async () => {
    if (!user || user.role !== 'owner') return;
    setSyncing(true);
    try {
      const accessToken = await getSupabaseAccessToken();
      if (!accessToken) {
        throw new Error(
          'Please link or sign in with your Supabase Cloud account first to sync.'
        );
      }
      await supabaseClient.ensureUserProfile(undefined, { allowCreateOwner: true });
      const syncRes = await runTwoWayWorkspaceSync(accessToken, supabaseClient, user);
      if (!syncRes.ok) {
        throw new Error(syncRes.error || 'Sync failed.');
      }
      setLastSyncedAt(new Date().toLocaleTimeString());
      setPresenceSyncVersion((v) => v + 1);
      await refreshData();
      const totalChanges =
        (syncRes.pushedToServer || 0) +
        (syncRes.pulledToCloud || 0) +
        (syncRes.deletedFromCloud || 0);
      if (totalChanges > 0) {
        showToast(t('toast.syncComplete', { count: totalChanges }));
      } else {
        showToast(t('toast.syncUpToDate'));
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleMobileAuthSuccess = (token: string, account: UserAccount) => {
    void supabase.auth.signOut().catch(() => {});
    supabaseClient.resetWorkspaceContext();
    setMobileToken(token);
    setUser(account);
    void setOfflineSessionSnapshot(account);
    setDisplayCurrency(account.defaultCurrency);
    redirectToHome();
    showToast(t('toast.welcome', { name: account.name }));
  };

  const handleLogout = async () => {
    loggingOutRef.current = true;
    notifyPresenceLogout();
    try {
      try {
        window.sessionStorage.removeItem('invoice_maker_pending_cloud_link');
      } catch {
        // ignore storage access issues
      }
      await Promise.allSettled([
        apiClient.logout(),
        supabase.auth.signOut().catch(() => supabase.auth.signOut({ scope: 'local' })),
        signOutGoogleDrive().catch(() => {}),
      ]);
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      await clearAllOfflineData();
      if (
        typeof window !== 'undefined' &&
        (window.location.hash.includes('access_token=') ||
          window.location.search.includes('code=') ||
          window.location.pathname !== '/')
      ) {
        window.history.replaceState(null, '', '/');
      }
    } catch {
      // ignore network error on logout
    } finally {
      supabaseClient.resetWorkspaceContext();
      userRef.current = null;
      serverSyncedAtRef.current = null;
      hasOlderRecordsRef.current = false;
      if (backgroundArchiveTimerRef.current) {
        clearTimeout(backgroundArchiveTimerRef.current);
        backgroundArchiveTimerRef.current = null;
      }
      if (deltaHintTimerRef.current) {
        clearTimeout(deltaHintTimerRef.current);
        deltaHintTimerRef.current = null;
      }
      setMobileToken(null);
      setUser(null);
      setPendingSyncCount(0);
      setProfiles([]);
      setClients([]);
      setItems([]);
      setInvoices([]);
      setStaff([]);
      setInventoryMovements([]);
      setAccountingEntries([]);
      setSelectedInvoiceIds([]);
      setFilters(DEFAULT_FILTERS);
      setActiveNav('home');
      loggingOutRef.current = false;
    }
  };

  const kpiFilteredInvoices = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    const minAmt = filters.amount ? Number(filters.amount) : null;
    const hasTimeFilter = Boolean(filters.timeFrom || filters.timeTo);

    return invoices.filter((inv) => {
      if (filters.clientId && inv.clientId !== filters.clientId) return false;
      if (filters.dateFrom && inv.issueDate < filters.dateFrom) return false;
      if (filters.dateTo && inv.issueDate > filters.dateTo) return false;

      if (hasTimeFilter) {
        const created = new Date(inv.createdAt);
        if (Number.isNaN(created.getTime())) return false;
        const hh = String(created.getHours()).padStart(2, '0');
        const mm = String(created.getMinutes()).padStart(2, '0');
        const invTime = `${hh}:${mm}`;

        if (filters.dateFrom && filters.dateTo && filters.dateFrom !== filters.dateTo) {
          if (inv.issueDate === filters.dateFrom && filters.timeFrom && invTime < filters.timeFrom) {
            return false;
          }
          if (inv.issueDate === filters.dateTo && filters.timeTo && invTime > filters.timeTo) {
            return false;
          }
        } else {
          if (filters.timeFrom && invTime < filters.timeFrom) return false;
          if (filters.timeTo && invTime > filters.timeTo) return false;
        }
      }

      if (minAmt !== null && Number.isFinite(minAmt) && inv.totalAmount < minAmt) return false;
      if (q) {
        const match =
          inv.invoiceNumber.toLowerCase().includes(q) ||
          inv.clientName.toLowerCase().includes(q) ||
          inv.profileName.toLowerCase().includes(q) ||
          getEffectiveInvoiceStatus(inv).toLowerCase().includes(q) ||
          (inv.createdByName || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [invoices, filters.clientId, filters.dateFrom, filters.dateTo, filters.timeFrom, filters.timeTo, filters.amount, filters.search]);

  const filteredInvoices = useMemo(() => {
    if (filters.status === 'all') return kpiFilteredInvoices;
    if (filters.status === 'due') {
      return kpiFilteredInvoices.filter((inv) => {
        const effectiveStatus = getEffectiveInvoiceStatus(inv);
        return effectiveStatus === 'unpaid' || effectiveStatus === 'partial';
      });
    }
    return kpiFilteredInvoices.filter((inv) => getEffectiveInvoiceStatus(inv) === filters.status);
  }, [kpiFilteredInvoices, filters.status]);

  const summary = useMemo(() => {
    let overallAmount = 0;
    let paidAmount = 0;
    let paidCount = 0;
    let unpaidAmount = 0;
    let unpaidCount = 0;
    let invoicedSales = 0;
    let cogs = 0;

    const itemById = new Map<string, CatalogItem>();
    const itemByName = new Map<string, CatalogItem>();
    for (const it of items) {
      itemById.set(it.id, it);
      if (it.name) {
        itemByName.set(it.name.trim().toLowerCase(), it);
      }
    }

    const movementCostByInvoiceItem = new Map<string, Map<string, number>>();
    for (const mov of inventoryMovements) {
      if (mov.referenceType !== 'invoice' || !mov.referenceId || !mov.itemId) continue;
      const cost =
        Number(mov.totalCost || 0) > 0
          ? Number(mov.totalCost)
          : Math.abs(Number(mov.quantityDelta || 0)) * Number(mov.unitCost || 0);
      if (cost <= 0) continue;
      let itemMap = movementCostByInvoiceItem.get(mov.referenceId);
      if (!itemMap) {
        itemMap = new Map<string, number>();
        movementCostByInvoiceItem.set(mov.referenceId, itemMap);
      }
      itemMap.set(mov.itemId, roundCurrency((itemMap.get(mov.itemId) || 0) + cost));
    }

    for (const inv of kpiFilteredInvoices) {
      const effectiveStatus = getEffectiveInvoiceStatus(inv);
      overallAmount += inv.totalAmount;
      if (effectiveStatus === 'draft') continue;
      paidAmount += getInvoicePaidAmount(inv);
      if (effectiveStatus === 'paid') {
        paidCount += 1;
      }
      if (effectiveStatus === 'unpaid' || effectiveStatus === 'partial') {
        unpaidAmount += getInvoiceBalanceDue(inv);
        unpaidCount += 1;
      }

      if (inv.docType !== 'estimate') {
        invoicedSales += Number(inv.totalAmount || 0);
        const invMovMap = movementCostByInvoiceItem.get(inv.id);
        const usedMovItemIds = new Set<string>();
        let invCogs = 0;
        for (const li of inv.lineItems || []) {
          const qty = Math.max(0, Number(li.quantity || 0));
          const matched =
            (li.itemId ? itemById.get(li.itemId) : undefined) ||
            itemByName.get((li.name || '').trim().toLowerCase());
          const resolvedItemId = li.itemId || matched?.id;
          const movCost = resolvedItemId && invMovMap ? invMovMap.get(resolvedItemId) : undefined;
          if (movCost !== undefined && resolvedItemId && !usedMovItemIds.has(resolvedItemId)) {
            invCogs += movCost;
            usedMovItemIds.add(resolvedItemId);
          } else if (matched && (matched.trackStock || Number(matched.costPrice || 0) > 0)) {
            invCogs += qty * Number(matched.costPrice || 0);
          }
        }
        if (invMovMap) {
          for (const [mid, mCost] of invMovMap.entries()) {
            if (!usedMovItemIds.has(mid)) {
              invCogs += mCost;
            }
          }
        }
        cogs += invCogs;
      }
    }

    const canIncludeAccounting =
      (user?.role === 'owner' || user?.role === 'manager') &&
      !filters.clientId &&
      !filters.search.trim() &&
      !filters.amount;

    let otherIncome = 0;
    let operatingExpenses = 0;
    if (canIncludeAccounting) {
      for (const entry of accountingEntries) {
        if (entry.currency !== displayCurrency) continue;
        if (filters.dateFrom && entry.entryDate < filters.dateFrom) continue;
        if (filters.dateTo && entry.entryDate > filters.dateTo) continue;
        const amt = Number(entry.amount || 0);
        if (entry.entryType === 'income') otherIncome += amt;
        else if (entry.entryType === 'expense' && !isInventoryPurchaseAccountingEntry(entry)) {
          operatingExpenses += amt;
        }
      }
    }

    const totalRevenue = roundCurrency(invoicedSales + otherIncome);
    const totalCost = roundCurrency(cogs + operatingExpenses);
    const netProfit = roundCurrency(totalRevenue - totalCost);

    return {
      overallAmount: roundCurrency(overallAmount),
      overallCount: kpiFilteredInvoices.length,
      paidAmount: roundCurrency(paidAmount),
      paidCount,
      unpaidAmount: roundCurrency(unpaidAmount),
      unpaidCount,
      totalCost,
      netProfit,
      includesOperatingExpenses: canIncludeAccounting,
    };
  }, [
    kpiFilteredInvoices,
    items,
    inventoryMovements,
    accountingEntries,
    displayCurrency,
    filters.clientId,
    filters.search,
    filters.amount,
    filters.dateFrom,
    filters.dateTo,
    user?.role,
  ]);

  const dueCustomerRows = useMemo<DueCustomerRow[]>(() => {
    const clientMap = new Map(clients.map((c) => [c.id, c]));
    const grouped = new Map<string, DueCustomerRow>();

    for (const inv of kpiFilteredInvoices) {
      const effectiveStatus = getEffectiveInvoiceStatus(inv);
      if (effectiveStatus !== 'unpaid' && effectiveStatus !== 'partial') continue;
      const due = getInvoiceBalanceDue(inv);
      if (due <= 0) continue;

      const matchedClient = inv.clientId ? clientMap.get(inv.clientId) : undefined;
      const clientName = matchedClient?.name || inv.clientName || 'Client';
      const phone = matchedClient?.phoneNumber || '';
      const groupKey = inv.clientId || clientName.trim().toLowerCase();
      const dueDate = (inv.dueDate || inv.issueDate || '').slice(0, 10);

      const existing = grouped.get(groupKey);
      if (existing) {
        existing.dueInvoices.push(inv);
        existing.totalDue = roundCurrency(existing.totalDue + due);
        if (dueDate && (!existing.oldestDueDate || dueDate < existing.oldestDueDate)) {
          existing.oldestDueDate = dueDate;
        }
      } else {
        grouped.set(groupKey, {
          key: groupKey,
          clientId: inv.clientId,
          clientName,
          phone,
          dueInvoices: [inv],
          oldestDueDate: dueDate,
          currency: inv.currency || displayCurrency,
          totalDue: due,
        });
      }
    }

    const list = Array.from(grouped.values());
    for (const row of list) {
      row.dueInvoices.sort((a, b) =>
        (a.dueDate || a.issueDate || '').localeCompare(b.dueDate || b.issueDate || '')
      );
    }
    return list.sort((a, b) => b.totalDue - a.totalDue);
  }, [kpiFilteredInvoices, clients, displayCurrency]);

  const hasActiveFilters = Boolean(
    filters.status !== 'all' ||
      filters.search.trim() ||
      filters.dateFrom ||
      filters.dateTo ||
      filters.timeFrom ||
      filters.timeTo ||
      filters.amount ||
      filters.clientId
  );

  const handleSaveProfile = async (
    data: Omit<BusinessProfile, 'id' | 'createdAt'>,
    id?: string
  ) => {
    if (!user) return;
    try {
      if (user.authMode === 'mobile') {
        await apiClient.saveProfile(data, id);
      } else {
        await supabaseClient.saveProfile(data, id);
      }
      await refreshData();
      void triggerBackgroundSync(user);
      showToast(id ? t('toast.profileUpdated') : t('toast.profileAdded'));
    } catch (err: any) {
      if (!isOfflineNetworkError(err)) throw err;
      const cacheKey = getWorkspaceCacheKey(user);
      const nextId = id || makeOfflineTempId('prf');
      const nowIso = new Date().toISOString();
      const nextProfiles = id
        ? profiles.map((p) => (p.id === id ? { ...p, ...data } : p))
        : [{ id: nextId, ...data, createdAt: nowIso }, ...profiles];
      setProfiles(nextProfiles);
      persistWorkspaceCache(user, { profiles: nextProfiles });
      await enqueueOfflineOp({
        workspaceKey: cacheKey,
        authMode: user.authMode,
        kind: 'save_profile',
        targetId: id,
        tempId: id ? undefined : nextId,
        payload: data,
      });
      setPendingSyncCount((c) => c + 1);
      showToast(t('pwa.savedOffline'));
    }
  };

  const handleSaveClient = async (data: Omit<ClientRecord, 'id' | 'createdAt'>, id?: string) => {
    if (!user) return;
    try {
      if (user.authMode === 'mobile') {
        await apiClient.saveClient(data, id);
      } else {
        await supabaseClient.saveClient(data, id);
      }
      await refreshData();
      void triggerBackgroundSync(user);
      showToast(id ? t('toast.clientUpdated') : t('toast.clientAdded'));
    } catch (err: any) {
      if (!isOfflineNetworkError(err)) throw err;
      const cacheKey = getWorkspaceCacheKey(user);
      const nextId = id || makeOfflineTempId('cli');
      const nowIso = new Date().toISOString();
      const nextClients = id
        ? clients.map((c) => (c.id === id ? { ...c, ...data } : c))
        : [{ id: nextId, ...data, createdAt: nowIso }, ...clients];
      setClients(nextClients);
      persistWorkspaceCache(user, { clients: nextClients });
      await enqueueOfflineOp({
        workspaceKey: cacheKey,
        authMode: user.authMode,
        kind: 'save_client',
        targetId: id,
        tempId: id ? undefined : nextId,
        payload: data,
      });
      setPendingSyncCount((c) => c + 1);
      showToast(t('pwa.savedOffline'));
    }
  };

  const handleSaveItem = async (
    data: Omit<CatalogItem, 'id' | 'createdAt'>,
    id?: string,
    options?: { toastMessage?: string; skipMovementLog?: boolean }
  ): Promise<CatalogItem | undefined> => {
    if (!user) return undefined;
    try {
      const savedItem =
        user.authMode === 'mobile'
          ? await apiClient.saveItem(data, id, { skipMovementLog: options?.skipMovementLog })
          : await supabaseClient.saveItem(data, id, { skipMovementLog: options?.skipMovementLog });
      await refreshData();
      void triggerBackgroundSync(user);
      showToast(options?.toastMessage || (id ? t('toast.itemUpdated') : t('toast.itemAdded')));
      return savedItem;
    } catch (err: any) {
      if (!isOfflineNetworkError(err)) throw err;
      const cacheKey = getWorkspaceCacheKey(user);
      const nextId = id || makeOfflineTempId('itm');
      const nowIso = new Date().toISOString();
      const offlineItem: CatalogItem = id
        ? { ...(itemById.get(id) || { id, createdAt: nowIso }), ...data, id, updatedAt: nowIso }
        : { id: nextId, ...data, createdAt: nowIso };
      setItems((prev) => {
        const nextItems = id
          ? prev.map((i) => (i.id === id ? offlineItem : i))
          : [offlineItem, ...prev];
        persistWorkspaceCache(user, { items: nextItems });
        return nextItems;
      });
      await enqueueOfflineOp({
        workspaceKey: cacheKey,
        authMode: user.authMode,
        kind: 'save_item',
        targetId: id,
        tempId: id ? undefined : nextId,
        payload: data,
      });
      setPendingSyncCount((c) => c + 1);
      showToast(t('pwa.savedOffline'));
      return offlineItem;
    }
  };

  const handleToggleItemInvoiceVisibility = async (item: CatalogItem) => {
    if (!user || (user.role !== 'owner' && user.role !== 'manager')) return;
    const nextVisible = item.showInInvoice === false;
    await handleSaveItem(
      {
        name: item.name,
        description: item.description,
        unitPrice: item.unitPrice,
        unitLabel: item.unitLabel,
        sku: item.sku || '',
        category: item.category || '',
        costPrice: Number(item.costPrice ?? 0),
        stockQty: Number(item.stockQty ?? 0),
        lowStockAlert: Number(item.lowStockAlert ?? 5),
        trackStock: Boolean(item.trackStock),
        showInInvoice: nextVisible,
      },
      item.id,
      {
        toastMessage: t(
          nextVisible ? 'inventory.toastInvoiceVisibleOn' : 'inventory.toastInvoiceVisibleOff',
          { name: item.name }
        ),
      }
    );
  };

  const handleResetItemStockToZero = async (item: CatalogItem) => {
    if (!user || (user.role !== 'owner' && user.role !== 'manager')) return;
    await handleSaveItem(
      {
        name: item.name,
        description: item.description,
        unitPrice: item.unitPrice,
        unitLabel: item.unitLabel,
        sku: item.sku || '',
        category: item.category || '',
        costPrice: Number(item.costPrice ?? 0),
        stockQty: 0,
        lowStockAlert: Number(item.lowStockAlert ?? 5),
        trackStock: Boolean(item.trackStock),
        showInInvoice: item.showInInvoice !== false,
      },
      item.id,
      {
        skipMovementLog: true,
        toastMessage: t('inventory.toastStockZeroed', { name: item.name }),
      }
    );
  };

  const handleAdjustInventory = async (input: InventoryAdjustmentInput) => {
    if (!user || (user.role !== 'owner' && user.role !== 'manager')) return;
    try {
      const res =
        user.authMode === 'mobile'
          ? await apiClient.adjustInventory(input)
          : await supabaseClient.adjustInventory(input);
      await refreshData();
      void triggerBackgroundSync(user);
      const qtyStr =
        res.movement.quantityDelta >= 0
          ? `+${res.movement.quantityDelta}`
          : String(res.movement.quantityDelta);
      showToast(t('inventory.toastAdjusted', { qty: qtyStr }));
    } catch (err: any) {
      if (!isOfflineNetworkError(err)) throw err;
      const cacheKey = getWorkspaceCacheKey(user);
      const targetItem = itemById.get(input.itemId);
      if (!targetItem) throw err;
      const mag = Math.max(0, Number(input.quantity ?? 0));
      const delta =
        typeof input.quantityDelta === 'number'
          ? input.quantityDelta
          : input.movementType === 'sale'
            ? -mag
            : input.movementType === 'adjustment' && input.direction === 'out'
              ? -mag
              : mag;
      const prevStock = Number(targetItem.stockQty ?? 0);
      const prevCost = Number(targetItem.costPrice ?? 0);
      const nextStock = Math.round((prevStock + delta) * 100) / 100;
      const unitCost = Math.max(0, Number(input.unitCost ?? targetItem.costPrice ?? 0));
      const nowIso = new Date().toISOString();
      const movId = makeOfflineTempId('mov');
      const baseTotalCost = Math.round(Math.abs(delta) * unitCost * 100) / 100;
      const customExpenseAmount =
        input.expenseAmount !== undefined && Number.isFinite(Number(input.expenseAmount))
          ? Math.round(Math.max(0, Number(input.expenseAmount)) * 100) / 100
          : baseTotalCost;
      const totalCost =
        input.movementType === 'purchase' && customExpenseAmount > 0
          ? customExpenseAmount
          : baseTotalCost;
      const nextCostPrice =
        input.movementType === 'purchase' && unitCost > 0
          ? prevStock > 0 && prevCost > 0 && nextStock > 0 && totalCost > 0
            ? Math.round(((prevStock * prevCost + totalCost) / nextStock) * 100) / 100
            : unitCost
          : prevCost;

      const updatedItem: CatalogItem = {
        ...targetItem,
        trackStock: true,
        stockQty: nextStock,
        costPrice: nextCostPrice,
        updatedAt: nowIso,
      };
      const offlineMov: InventoryMovementRecord = {
        id: movId,
        itemId: targetItem.id,
        itemName: targetItem.name,
        movementType: input.movementType,
        quantityDelta: delta,
        unitCost,
        totalCost,
        balanceAfter: nextStock,
        referenceType:
          input.recordExpense && input.movementType === 'purchase' && totalCost > 0
            ? 'expense'
            : 'manual',
        referenceId: '',
        referenceLabel: input.referenceLabel || '',
        note: input.note || '',
        movementDate: input.movementDate || nowIso.slice(0, 10),
        createdByUserId: user.id,
        createdByName: user.name,
        createdAt: nowIso,
      };

      const nextItems = items.map((i) => (i.id === targetItem.id ? updatedItem : i));
      const nextMovements = [offlineMov, ...inventoryMovements];
      let nextEntries = accountingEntries;
      if (input.recordExpense && input.movementType === 'purchase' && delta > 0 && totalCost > 0) {
        const accId = makeOfflineTempId('acc');
        offlineMov.referenceId = accId;
        const offlineAcc: AccountingEntryRecord = {
          id: accId,
          entryType: 'expense',
          category: (input.expenseCategory || '').trim() || 'Inventory Purchase',
          title:
            (input.expenseTitle || '').trim() ||
            `Stock Purchase: ${targetItem.name} (${delta})`,
          amount: totalCost,
          currency: input.currency || displayCurrency,
          paymentMethod: input.paymentMethod || 'cash',
          entryDate: offlineMov.movementDate,
          reference: offlineMov.referenceLabel || '',
          partyName: input.partyName || '',
          note: offlineMov.note,
          linkedItemId: targetItem.id,
          linkedMovementId: movId,
          createdByUserId: user.id,
          createdByName: user.name,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        nextEntries = [offlineAcc, ...accountingEntries];
      }

      setItems(nextItems);
      setInventoryMovements(nextMovements);
      setAccountingEntries(nextEntries);
      persistWorkspaceCache(user, {
        items: nextItems,
        inventoryMovements: nextMovements,
        accountingEntries: nextEntries,
      });
      await enqueueOfflineOp({
        workspaceKey: cacheKey,
        authMode: user.authMode,
        kind: 'adjust_inventory',
        tempId: movId,
        payload: input,
      });
      setPendingSyncCount((c) => c + 1);
      showToast(t('pwa.savedOffline'));
    }
  };

  const handleTransferInventory = async (input: InventoryTransferInput) => {
    if (!user || (user.role !== 'owner' && user.role !== 'manager')) return;
    try {
      const res =
        user.authMode === 'mobile'
          ? await apiClient.transferInventory(input)
          : await supabaseClient.transferInventory(input);
      await refreshData();
      void triggerBackgroundSync(user);
      showToast(
        t('inventory.toastTransferred', {
          qty: res.inMovement.quantityDelta,
          target: res.targetItem.name,
        })
      );
    } catch (err: any) {
      if (!isOfflineNetworkError(err)) throw err;
      const cacheKey = getWorkspaceCacheKey(user);
      const sourceItem = itemById.get(input.sourceItemId);
      const targetItem = itemById.get(input.targetItemId);
      if (!sourceItem || !targetItem) throw err;

      const transferQty = Math.round(Math.max(0, Number(input.transferQuantity) || 0) * 100) / 100;
      const netQty = Math.round(
        Math.max(0, Number(input.netReceivedQuantity ?? transferQty) || 0) * 100
      ) / 100;
      const sourcePrevStock = Number(sourceItem.stockQty ?? 0);

      const nowIso = new Date().toISOString();
      const movDate = input.movementDate || nowIso.slice(0, 10);
      const sourceNextStock = Math.round((sourcePrevStock - transferQty) * 100) / 100;
      const requestedSourceCost =
        input.sourceUnitCost !== undefined
          ? Math.round(Math.max(0, Number(input.sourceUnitCost) || 0) * 100) / 100
          : 0;
      const sourceCost =
        requestedSourceCost > 0 ? requestedSourceCost : Number(sourceItem.costPrice ?? 0);
      const transferredTotalCost = Math.round(transferQty * sourceCost * 100) / 100;

      const targetPrevStock = Number(targetItem.stockQty ?? 0);
      const targetNextStock = Math.round((targetPrevStock + netQty) * 100) / 100;
      const targetPrevCost = Number(targetItem.costPrice ?? 0);
      const incomingUnitCost =
        netQty > 0 && transferredTotalCost > 0
          ? Math.round((transferredTotalCost / netQty) * 100) / 100
          : targetPrevCost;
      const targetNextCost =
        transferredTotalCost > 0
          ? targetPrevStock > 0 && targetPrevCost > 0 && targetNextStock > 0
            ? Math.round(((targetPrevStock * targetPrevCost + transferredTotalCost) / targetNextStock) * 100) / 100
            : incomingUnitCost
          : targetPrevCost;

      const outMovId = makeOfflineTempId('mov');
      const inMovId = makeOfflineTempId('mov');
      const outMov: InventoryMovementRecord = {
        id: outMovId,
        itemId: sourceItem.id,
        itemName: sourceItem.name,
        movementType: 'adjustment',
        quantityDelta: -transferQty,
        unitCost: sourceCost,
        totalCost: transferredTotalCost,
        balanceAfter: sourceNextStock,
        referenceType: 'manual',
        referenceId: inMovId,
        referenceLabel: input.referenceLabel || 'Card → Meta Transfer',
        note: `${sourceItem.name} → ${targetItem.name} (+${netQty})`,
        movementDate: movDate,
        createdByUserId: user.id,
        createdByName: user.name,
        createdAt: nowIso,
      };
      const inMov: InventoryMovementRecord = {
        id: inMovId,
        itemId: targetItem.id,
        itemName: targetItem.name,
        movementType: 'adjustment',
        quantityDelta: netQty,
        unitCost: incomingUnitCost,
        totalCost: transferredTotalCost,
        balanceAfter: targetNextStock,
        referenceType: 'manual',
        referenceId: outMovId,
        referenceLabel: input.referenceLabel || 'Card → Meta Transfer',
        note: `From ${sourceItem.name} (-${transferQty})`,
        movementDate: movDate,
        createdByUserId: user.id,
        createdByName: user.name,
        createdAt: nowIso,
      };

      const nextItems = items.map((it) => {
        if (it.id === sourceItem.id) {
          return { ...it, trackStock: true, stockQty: sourceNextStock, updatedAt: nowIso };
        }
        if (it.id === targetItem.id) {
          return {
            ...it,
            trackStock: true,
            stockQty: targetNextStock,
            costPrice: targetNextCost,
            updatedAt: nowIso,
          };
        }
        return it;
      });
      const nextMovements = [inMov, outMov, ...inventoryMovements];
      setItems(nextItems);
      setInventoryMovements(nextMovements);
      persistWorkspaceCache(user, { items: nextItems, inventoryMovements: nextMovements });
      await enqueueOfflineOp({
        workspaceKey: cacheKey,
        authMode: user.authMode,
        kind: 'transfer_inventory',
        tempId: inMovId,
        payload: input,
      });
      setPendingSyncCount((c) => c + 1);
      showToast(t('pwa.savedOffline'));
    }
  };

  const handleSaveAccountingEntry = async (input: AccountingEntryInput, id?: string) => {
    if (!user || (user.role !== 'owner' && user.role !== 'manager')) return;
    try {
      if (user.authMode === 'mobile') {
        await apiClient.saveAccountingEntry(input, id);
      } else {
        await supabaseClient.saveAccountingEntry(input, id);
      }
      await refreshData();
      void triggerBackgroundSync(user);
      showToast(t('accounting.toastSaved'));
    } catch (err: any) {
      if (!isOfflineNetworkError(err)) throw err;
      const cacheKey = getWorkspaceCacheKey(user);
      const nextId = id || makeOfflineTempId('acc');
      const nowIso = new Date().toISOString();
      const offlineRecord: AccountingEntryRecord = {
        id: nextId,
        entryType: input.entryType,
        category: input.category,
        title: input.title,
        amount: roundCurrency(input.amount),
        currency: input.currency,
        paymentMethod: input.paymentMethod,
        entryDate: input.entryDate || nowIso.slice(0, 10),
        reference: input.reference || '',
        partyName: input.partyName || '',
        note: input.note || '',
        linkedItemId: input.linkedItemId,
        linkedMovementId: input.linkedMovementId,
        createdByUserId: user.id,
        createdByName: user.name,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const nextEntries = id
        ? accountingEntries.map((e) =>
            e.id === id ? { ...offlineRecord, createdAt: e.createdAt } : e
          )
        : [offlineRecord, ...accountingEntries];
      setAccountingEntries(nextEntries);
      persistWorkspaceCache(user, { accountingEntries: nextEntries });
      await enqueueOfflineOp({
        workspaceKey: cacheKey,
        authMode: user.authMode,
        kind: 'save_accounting_entry',
        targetId: id,
        tempId: id ? undefined : nextId,
        payload: input,
      });
      setPendingSyncCount((c) => c + 1);
      showToast(t('pwa.savedOffline'));
    }
  };

  const handleSaveInvoice = async (data: InvoiceInput, id?: string) => {
    if (!user) return;
    try {
      const saved =
        user.authMode === 'mobile'
          ? await apiClient.saveInvoice(data, id)
          : await supabaseClient.saveInvoice(data, id);
      await refreshData();
      void triggerBackgroundSync(user);
      showToast(id ? t('toast.invoiceUpdated') : t('toast.invoiceCreated'));
      if (!id && saved) {
        setSharingInvoice(saved);
      }
    } catch (err: any) {
      if (!isOfflineNetworkError(err)) throw err;

      const cacheKey = getWorkspaceCacheKey(user);
      const nextId = id || makeOfflineTempId('inv');
      const existingOffline = id ? invoiceById.get(id) : undefined;
      const nowIso = new Date().toISOString();
      const subtotal = Number(
        data.lineItems
          .reduce((sum, li) => sum + Number(li.quantity || 0) * Number(li.unitPrice || 0), 0)
          .toFixed(2)
      );
      const taxAmount = Number(((subtotal * Number(data.taxRate || 0)) / 100).toFixed(2));
      const totalAmount = Number(
        Math.max(0, subtotal + taxAmount - Number(data.discountAmount || 0)).toFixed(2)
      );
      const existingPayments = existingOffline?.payments || [];
      const recordedSum = roundCurrency(
        existingPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0)
      );
      let offlinePaid = Math.min(totalAmount, recordedSum);
      let offlinePayments = existingPayments;
      if (data.status !== 'draft' && existingPayments.length === 0) {
        if (data.initialPayment && Number(data.initialPayment.amount) > 0) {
          offlinePaid = Math.min(totalAmount, roundCurrency(Number(data.initialPayment.amount)));
        } else if (typeof data.paidAmount === 'number' && data.paidAmount > 0) {
          offlinePaid = Math.min(totalAmount, roundCurrency(data.paidAmount));
        } else if (data.status === 'paid') {
          offlinePaid = totalAmount;
        } else if (data.status === 'unpaid') {
          offlinePaid = 0;
        }
        if (offlinePaid > 0) {
          const dStr = nowIso.slice(0, 10).replace(/-/g, '');
          offlinePayments = [
            {
              id: makeOfflineTempId('pay'),
              invoiceId: nextId,
              receiptNumber: `REC-${dStr}-OFFL`,
              amount: offlinePaid,
              paymentDate: data.initialPayment?.paymentDate || data.issueDate,
              method: data.initialPayment?.method || 'cash',
              reference: data.initialPayment?.reference || '',
              note: data.initialPayment?.note || '',
              createdByUserId: user.id,
              createdByName: user.name,
              createdAt: nowIso,
            },
          ];
        }
      }
      const offlineStatus: InvoiceStatus =
        data.status === 'draft'
          ? 'draft'
          : offlinePaid >= totalAmount && totalAmount > 0
            ? 'paid'
            : offlinePaid > 0
              ? 'partial'
              : data.status === 'paid' && totalAmount === 0
                ? 'paid'
                : 'unpaid';

      const offlineRecord: InvoiceRecord = {
        id: nextId,
        invoiceNumber: data.invoiceNumber,
        docType: data.docType,
        clientId: data.clientId,
        clientName: data.clientName,
        profileId: data.profileId,
        profileName: data.profileName,
        issueDate: data.issueDate,
        dueDate: data.dueDate,
        currency: data.currency,
        status: offlineStatus,
        templateId: data.templateId,
        subtotal,
        taxRate: data.taxRate,
        taxAmount,
        discountAmount: data.discountAmount,
        totalAmount,
        paidAmount: offlinePaid,
        payments: offlinePayments,
        notes: data.notes,
        shareToken: existingOffline?.shareToken || generateClientShareToken(),
        lineItems: data.lineItems,
        createdByUserId: user.id,
        createdByEmail: user.email,
        createdByName: user.name,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const nextInvoices = id
        ? invoices.map((inv) => (inv.id === id ? { ...offlineRecord, createdAt: inv.createdAt } : inv))
        : [offlineRecord, ...invoices];
      const syncReason: OfflineInvoiceSyncReason =
        offlineStatus === 'draft'
          ? 'draft'
          : data.docType === 'estimate'
            ? 'estimate'
            : id
              ? 'edit'
              : 'create';
      const optimisticStock = applyOptimisticInvoiceStockSync({
        invoiceId: nextId,
        prevItems: itemsRef.current,
        prevMovements: inventoryMovementsRef.current,
        nextDoc: {
          docType: data.docType,
          status: offlineStatus,
          invoiceNumber: data.invoiceNumber,
          issueDate: data.issueDate,
          lineItems: data.lineItems,
        },
        reason: syncReason,
        actor: user,
      });
      setInvoices(nextInvoices);
      setItems(optimisticStock.items);
      setInventoryMovements(optimisticStock.movements);
      persistWorkspaceCache(user, {
        invoices: nextInvoices,
        items: optimisticStock.items,
        inventoryMovements: optimisticStock.movements,
      });
      await enqueueOfflineOp({
        workspaceKey: cacheKey,
        authMode: user.authMode,
        kind: 'save_invoice',
        targetId: id,
        tempId: id ? undefined : nextId,
        payload: data,
      });
      setPendingSyncCount((c) => c + 1);
      showToast(t('pwa.savedOffline'));
      if (!id) {
        setSharingInvoice(offlineRecord);
      }
    }
  };

  const handleStatusChange = async (invoiceId: string, status: InvoiceStatus) => {
    if (!user) return;
    const prevInvoice = invoicesRef.current.find((inv) => inv.id === invoiceId);
    const nextInvoices = invoices.map((inv) => {
      if (inv.id !== invoiceId) return inv;
      const nextPaid =
        status === 'paid'
          ? inv.totalAmount
          : status === 'unpaid'
            ? 0
            : inv.paidAmount ?? 0;
      return {
        ...inv,
        status,
        paidAmount: nextPaid,
        payments: status === 'unpaid' ? [] : inv.payments,
      };
    });
    setInvoices(nextInvoices);
    persistWorkspaceCache(user, { invoices: nextInvoices });
    try {
      const res =
        user.authMode === 'mobile'
          ? await apiClient.updateInvoiceStatus(invoiceId, status)
          : await supabaseClient.updateInvoiceStatus(invoiceId, status);
      if (res?.invoice) {
        const syncedInvoices = invoicesRef.current.map((inv) =>
          inv.id === invoiceId ? res.invoice! : inv
        );
        setInvoices(syncedInvoices);
        persistWorkspaceCache(user, { invoices: syncedInvoices });
      }
      await refreshData();
      void triggerBackgroundSync(user);
      const statusLabel = t(
        status === 'paid'
          ? 'status.paid'
          : status === 'partial'
            ? 'status.partial'
            : status === 'draft'
              ? 'status.draft'
              : 'status.unpaid'
      );
      showToast(t('toast.statusUpdated', { status: statusLabel }));
    } catch (err: any) {
      if (isOfflineNetworkError(err)) {
        if (prevInvoice) {
          const optimisticStock = applyOptimisticInvoiceStockSync({
            invoiceId,
            prevItems: itemsRef.current,
            prevMovements: inventoryMovementsRef.current,
            nextDoc: {
              docType: prevInvoice.docType,
              status,
              invoiceNumber: prevInvoice.invoiceNumber,
              issueDate: prevInvoice.issueDate,
              lineItems: prevInvoice.lineItems,
            },
            reason: status === 'draft' ? 'draft' : prevInvoice.docType === 'estimate' ? 'estimate' : 'edit',
            actor: user,
          });
          setItems(optimisticStock.items);
          setInventoryMovements(optimisticStock.movements);
          persistWorkspaceCache(user, {
            invoices: nextInvoices,
            items: optimisticStock.items,
            inventoryMovements: optimisticStock.movements,
          });
        }
        await enqueueOfflineOp({
          workspaceKey: getWorkspaceCacheKey(user),
          authMode: user.authMode,
          kind: 'update_invoice_status',
          targetId: invoiceId,
          payload: { status },
        });
        setPendingSyncCount((c) => c + 1);
        showToast(t('pwa.savedOffline'));
        return;
      }
      await refreshData();
      showToast(err?.message || 'Failed to update status.', 'error');
    }
  };

  const handleRecordPayment = async (
    invoiceId: string,
    input: InvoicePaymentInput
  ): Promise<{ invoice: InvoiceRecord; payment: InvoicePaymentRecord }> => {
    if (!user) throw new Error('Not signed in');
    try {
      const res =
        user.authMode === 'mobile'
          ? await apiClient.recordInvoicePayment(invoiceId, input)
          : await supabaseClient.recordInvoicePayment(invoiceId, input);
      const nextInvoices = invoices.map((inv) =>
        inv.id === invoiceId ? res.invoice : inv
      );
      setInvoices(nextInvoices);
      persistWorkspaceCache(user, { invoices: nextInvoices });
      void triggerBackgroundSync(user);
      showToast(t('payments.recordedSuccess'));
      return res;
    } catch (err: any) {
      if (!isOfflineNetworkError(err)) throw err;
      const target = invoiceById.get(invoiceId);
      if (!target) throw err;
      const currentPaid = getInvoicePaidAmount(target);
      const remaining = getInvoiceBalanceDue(target);
      const safeAmount = Math.min(remaining, Math.max(0, roundCurrency(input.amount)));
      const nowIso = new Date().toISOString();
      const dStr = nowIso.slice(0, 10).replace(/-/g, '');
      const rand = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0');
      const offlinePayment: InvoicePaymentRecord = {
        id: makeOfflineTempId('pay'),
        invoiceId,
        receiptNumber: `REC-${dStr}-${rand}`,
        amount: safeAmount,
        paymentDate: input.paymentDate || nowIso.slice(0, 10),
        method: input.method,
        reference: input.reference || '',
        note: input.note || '',
        createdByUserId: user.id,
        createdByName: user.name,
        createdAt: nowIso,
      };
      const nextPaid = Math.min(target.totalAmount, roundCurrency(currentPaid + safeAmount));
      const nextStatus: InvoiceStatus =
        nextPaid >= target.totalAmount && target.totalAmount > 0 ? 'paid' : 'partial';
      const updatedInvoice: InvoiceRecord = {
        ...target,
        paidAmount: nextPaid,
        status: nextStatus,
        payments: [offlinePayment, ...(target.payments || [])],
        updatedAt: nowIso,
      };
      const nextInvoices = invoices.map((inv) =>
        inv.id === invoiceId ? updatedInvoice : inv
      );
      setInvoices(nextInvoices);
      persistWorkspaceCache(user, { invoices: nextInvoices });
      await enqueueOfflineOp({
        workspaceKey: getWorkspaceCacheKey(user),
        authMode: user.authMode,
        kind: 'record_payment',
        targetId: invoiceId,
        payload: input,
      });
      setPendingSyncCount((c) => c + 1);
      showToast(t('pwa.savedOffline'));
      return { invoice: updatedInvoice, payment: offlinePayment };
    }
  };

  const handleRecordBulkPayment = async (
    clientId: string,
    input: BulkClientPaymentInput
  ): Promise<BulkClientPaymentResult> => {
    if (!user) throw new Error('Not signed in');
    try {
      const res =
        user.authMode === 'mobile'
          ? await apiClient.recordBulkClientPayment(clientId, input)
          : await supabaseClient.recordBulkClientPayment(clientId, input);
      const updatedMap = new Map(res.invoices.map((inv) => [inv.id, inv]));
      const nextInvoices = invoices.map((inv) => updatedMap.get(inv.id) || inv);
      setInvoices(nextInvoices);
      persistWorkspaceCache(user, { invoices: nextInvoices });
      void triggerBackgroundSync(user);
      showToast(
        res.invoices.length > 1
          ? t('payments.bulkRecordedSuccess', { count: res.invoices.length })
          : t('payments.recordedSuccess')
      );
      return res;
    } catch (err: any) {
      if (!isOfflineNetworkError(err)) throw err;
      const openClientInvoices = invoices
        .filter(
          (inv) =>
            inv.clientId === clientId &&
            inv.status !== 'draft' &&
            getInvoiceBalanceDue(inv) > 0 &&
            (!input.currency || inv.currency === input.currency)
        )
        .slice()
        .sort((a, b) => {
          const byIssue = (a.issueDate || '').localeCompare(b.issueDate || '');
          if (byIssue !== 0) return byIssue;
          const byCreated = (a.createdAt || '').localeCompare(b.createdAt || '');
          if (byCreated !== 0) return byCreated;
          return (a.invoiceNumber || '').localeCompare(b.invoiceNumber || '');
        });
      if (openClientInvoices.length === 0) throw err;

      const totalRemaining = roundCurrency(
        openClientInvoices.reduce((sum, inv) => sum + getInvoiceBalanceDue(inv), 0)
      );
      let left = Math.min(totalRemaining, Math.max(0, roundCurrency(input.amount)));
      const nowIso = new Date().toISOString();
      const dStr = nowIso.slice(0, 10).replace(/-/g, '');
      const rand = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0');
      const receiptNumber = `REC-${dStr}-${rand}`;

      const updatedMap = new Map<string, InvoiceRecord>();
      const createdPayments: InvoicePaymentRecord[] = [];
      let totalAllocated = 0;

      for (const inv of openClientInvoices) {
        if (left <= 0.001) break;
        const invDue = getInvoiceBalanceDue(inv);
        const alloc = roundCurrency(Math.min(invDue, left));
        if (alloc <= 0) continue;

        const pay: InvoicePaymentRecord = {
          id: makeOfflineTempId('pay'),
          invoiceId: inv.id,
          receiptNumber,
          amount: alloc,
          paymentDate: input.paymentDate || nowIso.slice(0, 10),
          method: input.method,
          reference: input.reference || '',
          note: input.note || '',
          createdByUserId: user.id,
          createdByName: user.name,
          createdAt: nowIso,
        };
        const nextPaid = Math.min(inv.totalAmount, roundCurrency(getInvoicePaidAmount(inv) + alloc));
        const nextStatus: InvoiceStatus =
          nextPaid >= inv.totalAmount && inv.totalAmount > 0 ? 'paid' : 'partial';

        updatedMap.set(inv.id, {
          ...inv,
          paidAmount: nextPaid,
          status: nextStatus,
          payments: [pay, ...(inv.payments || [])],
          updatedAt: nowIso,
        });
        createdPayments.push(pay);
        totalAllocated = roundCurrency(totalAllocated + alloc);
        left = roundCurrency(left - alloc);
      }

      const nextInvoices = invoices.map((inv) => updatedMap.get(inv.id) || inv);
      setInvoices(nextInvoices);
      persistWorkspaceCache(user, { invoices: nextInvoices });
      await enqueueOfflineOp({
        workspaceKey: getWorkspaceCacheKey(user),
        authMode: user.authMode,
        kind: 'record_bulk_payment',
        targetId: clientId,
        payload: input,
      });
      setPendingSyncCount((c) => c + 1);
      showToast(t('pwa.savedOffline'));
      return {
        receiptNumber,
        totalAmount: totalAllocated,
        invoices: Array.from(updatedMap.values()),
        payments: createdPayments,
      };
    }
  };

  const handleDeletePayment = async (invoiceId: string, paymentId: string) => {
    if (!user || (user.role !== 'owner' && user.role !== 'manager')) return;
    try {
      const res =
        user.authMode === 'mobile'
          ? await apiClient.deleteInvoicePayment(invoiceId, paymentId)
          : await supabaseClient.deleteInvoicePayment(invoiceId, paymentId);
      const updatedMap = new Map(res.updatedInvoices.map((inv) => [inv.id, inv]));
      const nextInvoices = invoices.map((inv) => updatedMap.get(inv.id) || inv);
      setInvoices(nextInvoices);
      persistWorkspaceCache(user, { invoices: nextInvoices });
      if (
        viewingReceipt &&
        (viewingReceipt.payment.id === paymentId ||
          updatedMap.has(viewingReceipt.invoiceId))
      ) {
        setViewingReceipt(null);
      }
      void triggerBackgroundSync(user);
      showToast(
        res.updatedInvoices.length > 1
          ? t('payments.bulkDeletedSuccess', { count: res.updatedInvoices.length })
          : t('payments.deletedSuccess')
      );
    } catch (err: any) {
      if (!isOfflineNetworkError(err)) {
        showToast(err?.message || 'Failed to delete payment.', 'error');
        return;
      }
      const target = invoiceById.get(invoiceId);
      if (!target) return;
      const targetPay = (target.payments || []).find((p) => p.id === paymentId);
      const sharedReceiptNo = targetPay?.receiptNumber;
      const nowIso = new Date().toISOString();

      const nextInvoices = invoices.map((inv) => {
        const shouldTouch =
          inv.id === invoiceId ||
          (Boolean(sharedReceiptNo) &&
            inv.clientId === target.clientId &&
            (inv.payments || []).some((p) => p.receiptNumber === sharedReceiptNo));
        if (!shouldTouch) return inv;

        const nextPayments = (inv.payments || []).filter((p) =>
          sharedReceiptNo ? p.receiptNumber !== sharedReceiptNo : p.id !== paymentId
        );
        const nextPaid = Math.min(
          inv.totalAmount,
          roundCurrency(nextPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0))
        );
        const nextStatus: InvoiceStatus =
          inv.status === 'draft'
            ? 'draft'
            : nextPaid >= inv.totalAmount && inv.totalAmount > 0
              ? 'paid'
              : nextPaid > 0
                ? 'partial'
                : 'unpaid';
        return {
          ...inv,
          paidAmount: nextPaid,
          status: nextStatus,
          payments: nextPayments,
          updatedAt: nowIso,
        };
      });
      setInvoices(nextInvoices);
      persistWorkspaceCache(user, { invoices: nextInvoices });
      if (
        viewingReceipt &&
        (viewingReceipt.payment.id === paymentId ||
          (sharedReceiptNo && viewingReceipt.payment.receiptNumber === sharedReceiptNo))
      ) {
        setViewingReceipt(null);
      }
      await enqueueOfflineOp({
        workspaceKey: getWorkspaceCacheKey(user),
        authMode: user.authMode,
        kind: 'delete_payment',
        targetId: invoiceId,
        payload: { paymentId },
      });
      setPendingSyncCount((c) => c + 1);
      showToast(t('pwa.savedOffline'));
    }
  };

  const handleInvoiceTemplateChange = async (invoiceId: string, templateId: TemplateId) => {
    if (!user) return;
    const nextInvoices = invoices.map((inv) =>
      inv.id === invoiceId ? { ...inv, templateId } : inv
    );
    setInvoices(nextInvoices);
    persistWorkspaceCache(user, { invoices: nextInvoices });
    try {
      if (user.authMode === 'mobile') {
        await apiClient.updateInvoiceTemplate(invoiceId, templateId);
      } else {
        await supabaseClient.updateInvoiceTemplate(invoiceId, templateId);
      }
      void triggerBackgroundSync(user);
      showToast(t('toast.templateUpdated'));
    } catch (err: any) {
      if (isOfflineNetworkError(err)) {
        await enqueueOfflineOp({
          workspaceKey: getWorkspaceCacheKey(user),
          authMode: user.authMode,
          kind: 'update_invoice_template',
          targetId: invoiceId,
          payload: { templateId },
        });
        setPendingSyncCount((c) => c + 1);
        showToast(t('pwa.savedOffline'));
        return;
      }
      await refreshData();
      showToast(err?.message || 'Failed to update template.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !user) return;
    setDeleting(true);
    const pendingDeletes: SyncDeletedEntry[] = [];
    let handledOffline = false;
    const nowIso = new Date().toISOString();
    const cacheKey = getWorkspaceCacheKey(user);
    try {
      if (deleteTarget.kind === 'invoice') {
        try {
          if (user.authMode === 'mobile') await apiClient.deleteInvoice(deleteTarget.item.id);
          else {
            await supabaseClient.deleteInvoice(deleteTarget.item.id);
            pendingDeletes.push({
              entityType: 'invoice',
              entityId: deleteTarget.item.id,
              deletedAt: nowIso,
            });
          }
          showToast(t('toast.invoiceDeleted'));
        } catch (err: any) {
          if (!isOfflineNetworkError(err)) throw err;
          handledOffline = true;
          await enqueueOfflineOp({
            workspaceKey: cacheKey,
            authMode: user.authMode,
            kind: 'delete_invoice',
            targetId: deleteTarget.item.id,
          });
          setPendingSyncCount((c) => c + 1);
          showToast(t('pwa.savedOffline'));
        }
        const nextInvoices = invoices.filter((inv) => inv.id !== deleteTarget.item.id);
        setInvoices(nextInvoices);
        if (handledOffline) {
          const optimisticStock = applyOptimisticInvoiceStockSync({
            invoiceId: deleteTarget.item.id,
            prevItems: itemsRef.current,
            prevMovements: inventoryMovementsRef.current,
            nextDoc: null,
            reason: 'deleted',
            actor: user,
          });
          setItems(optimisticStock.items);
          setInventoryMovements(optimisticStock.movements);
          persistWorkspaceCache(user, {
            invoices: nextInvoices,
            items: optimisticStock.items,
            inventoryMovements: optimisticStock.movements,
          });
        } else {
          persistWorkspaceCache(user, { invoices: nextInvoices });
        }
        setSelectedInvoiceIds((prev) => prev.filter((id) => id !== deleteTarget.item.id));
      } else if (deleteTarget.kind === 'bulkInvoices') {
        let queuedOffline = false;
        const offlineDeletedIds: string[] = [];
        for (const id of deleteTarget.ids) {
          try {
            if (user.authMode === 'mobile') await apiClient.deleteInvoice(id);
            else {
              await supabaseClient.deleteInvoice(id);
              pendingDeletes.push({ entityType: 'invoice', entityId: id, deletedAt: nowIso });
            }
          } catch (err: any) {
            if (!isOfflineNetworkError(err)) throw err;
            queuedOffline = true;
            handledOffline = true;
            offlineDeletedIds.push(id);
            await enqueueOfflineOp({
              workspaceKey: cacheKey,
              authMode: user.authMode,
              kind: 'delete_invoice',
              targetId: id,
            });
            setPendingSyncCount((c) => c + 1);
          }
        }
        const idSet = new Set(deleteTarget.ids);
        const nextInvoices = invoices.filter((inv) => !idSet.has(inv.id));
        setInvoices(nextInvoices);
        if (offlineDeletedIds.length > 0) {
          let nextItems = itemsRef.current;
          let nextMovements = inventoryMovementsRef.current;
          for (const invId of offlineDeletedIds) {
            const res = applyOptimisticInvoiceStockSync({
              invoiceId: invId,
              prevItems: nextItems,
              prevMovements: nextMovements,
              nextDoc: null,
              reason: 'deleted',
              actor: user,
            });
            nextItems = res.items;
            nextMovements = res.movements;
          }
          setItems(nextItems);
          setInventoryMovements(nextMovements);
          persistWorkspaceCache(user, {
            invoices: nextInvoices,
            items: nextItems,
            inventoryMovements: nextMovements,
          });
        } else {
          persistWorkspaceCache(user, { invoices: nextInvoices });
        }
        setSelectedInvoiceIds([]);
        showToast(queuedOffline ? t('pwa.savedOffline') : t('toast.bulkDeleted', { count: deleteTarget.ids.length }));
      } else if (deleteTarget.kind === 'client') {
        try {
          if (user.authMode === 'mobile') await apiClient.deleteClient(deleteTarget.item.id);
          else {
            await supabaseClient.deleteClient(deleteTarget.item.id);
            pendingDeletes.push({
              entityType: 'client',
              entityId: deleteTarget.item.id,
              deletedAt: nowIso,
            });
          }
          showToast(t('toast.clientDeleted'));
        } catch (err: any) {
          if (!isOfflineNetworkError(err)) throw err;
          await enqueueOfflineOp({
            workspaceKey: cacheKey,
            authMode: user.authMode,
            kind: 'delete_client',
            targetId: deleteTarget.item.id,
          });
          setPendingSyncCount((c) => c + 1);
          showToast(t('pwa.savedOffline'));
        }
        const nextClients = clients.filter((c) => c.id !== deleteTarget.item.id);
        setClients(nextClients);
        persistWorkspaceCache(user, { clients: nextClients });
      } else if (deleteTarget.kind === 'profile') {
        try {
          if (user.authMode === 'mobile') await apiClient.deleteProfile(deleteTarget.item.id);
          else {
            await supabaseClient.deleteProfile(deleteTarget.item.id);
            pendingDeletes.push({
              entityType: 'profile',
              entityId: deleteTarget.item.id,
              deletedAt: nowIso,
            });
          }
          showToast(t('toast.profileDeleted'));
        } catch (err: any) {
          if (!isOfflineNetworkError(err)) throw err;
          await enqueueOfflineOp({
            workspaceKey: cacheKey,
            authMode: user.authMode,
            kind: 'delete_profile',
            targetId: deleteTarget.item.id,
          });
          setPendingSyncCount((c) => c + 1);
          showToast(t('pwa.savedOffline'));
        }
        const nextProfiles = profiles.filter((p) => p.id !== deleteTarget.item.id);
        setProfiles(nextProfiles);
        persistWorkspaceCache(user, { profiles: nextProfiles });
      } else if (deleteTarget.kind === 'catalogItem') {
        const deletedItemId = deleteTarget.item.id;
        const deletedMovIdSet = new Set<string>(
          inventoryMovementsRef.current
            .filter((m) => m.itemId === deletedItemId)
            .map((m) => m.id)
        );
        const deletedAccIdSet = new Set<string>(
          accountingEntriesRef.current
            .filter(
              (e) =>
                e.linkedItemId === deletedItemId ||
                (e.linkedMovementId && deletedMovIdSet.has(e.linkedMovementId))
            )
            .map((e) => e.id)
        );
        for (const m of inventoryMovementsRef.current) {
          if (m.itemId === deletedItemId && m.referenceType === 'expense' && m.referenceId) {
            deletedAccIdSet.add(m.referenceId);
          }
        }
        try {
          if (user.authMode === 'mobile') {
            const res = await apiClient.deleteItem(deletedItemId);
            for (const mid of res?.deletedMovementIds || []) deletedMovIdSet.add(mid);
            for (const aid of res?.deletedAccountingIds || []) deletedAccIdSet.add(aid);
          } else {
            const res = await supabaseClient.deleteItem(deletedItemId);
            for (const mid of res?.deletedMovementIds || []) deletedMovIdSet.add(mid);
            for (const aid of res?.deletedAccountingIds || []) deletedAccIdSet.add(aid);
            pendingDeletes.push({
              entityType: 'item',
              entityId: deletedItemId,
              deletedAt: nowIso,
            });
            for (const mid of deletedMovIdSet) {
              pendingDeletes.push({
                entityType: 'inventory_movement',
                entityId: mid,
                deletedAt: nowIso,
              });
            }
            for (const aid of deletedAccIdSet) {
              pendingDeletes.push({
                entityType: 'accounting_entry',
                entityId: aid,
                deletedAt: nowIso,
              });
            }
          }
          showToast(t('toast.itemDeleted'));
        } catch (err: any) {
          if (!isOfflineNetworkError(err)) throw err;
          await enqueueOfflineOp({
            workspaceKey: cacheKey,
            authMode: user.authMode,
            kind: 'delete_item',
            targetId: deletedItemId,
          });
          setPendingSyncCount((c) => c + 1);
          showToast(t('pwa.savedOffline'));
        }
        const nextItems = items.filter((i) => i.id !== deletedItemId);
        const nextMovements = inventoryMovementsRef.current.filter(
          (m) => !deletedMovIdSet.has(m.id)
        );
        const nextEntries = accountingEntriesRef.current.filter(
          (e) => !deletedAccIdSet.has(e.id)
        );
        setItems(nextItems);
        setInventoryMovements(nextMovements);
        setAccountingEntries(nextEntries);
        persistWorkspaceCache(user, {
          items: nextItems,
          inventoryMovements: nextMovements,
          accountingEntries: nextEntries,
        });
      } else if (deleteTarget.kind === 'staff') {
        if (user.authMode === 'mobile') {
          await apiClient.deleteStaff(deleteTarget.item.id);
        } else {
          await supabaseClient.deleteStaff(deleteTarget.item.id);
          pendingDeletes.push({
            entityType: 'staff',
            entityId: deleteTarget.item.id,
            deletedAt: nowIso,
          });
          const accessToken = await getSupabaseAccessToken().catch(() => '');
          if (accessToken) {
            await syncCloudCredentialsToServer(accessToken, {
              action: 'delete_staff',
              staffId: deleteTarget.item.id,
            });
          }
        }
        showToast(t('toast.staffDeleted'));
      } else if (deleteTarget.kind === 'inventoryMovement') {
        const mov = deleteTarget.item;
        let deletedIds: string[] = [mov.id];
        const deletedAccIdSet = new Set<string>();
        if (mov.referenceType === 'expense' && mov.referenceId) {
          deletedAccIdSet.add(mov.referenceId);
        }
        for (const e of accountingEntriesRef.current) {
          if (e.linkedMovementId && e.linkedMovementId === mov.id) {
            deletedAccIdSet.add(e.id);
          }
        }
        try {
          if (user.authMode === 'mobile') {
            const res = await apiClient.deleteInventoryMovement(mov.id);
            if (Array.isArray(res?.deletedIds) && res.deletedIds.length > 0) {
              deletedIds = res.deletedIds;
            }
            for (const aid of res?.deletedAccountingIds || []) deletedAccIdSet.add(aid);
          } else {
            const res = await supabaseClient.deleteInventoryMovement(mov.id);
            if (Array.isArray(res?.deletedIds) && res.deletedIds.length > 0) {
              deletedIds = res.deletedIds;
            }
            for (const aid of res?.deletedAccountingIds || []) deletedAccIdSet.add(aid);
            const delMovSet = new Set(deletedIds);
            for (const e of accountingEntriesRef.current) {
              if (e.linkedMovementId && delMovSet.has(e.linkedMovementId)) {
                deletedAccIdSet.add(e.id);
              }
            }
            for (const delId of deletedIds) {
              pendingDeletes.push({
                entityType: 'inventory_movement',
                entityId: delId,
                deletedAt: nowIso,
              });
            }
            for (const aid of deletedAccIdSet) {
              pendingDeletes.push({
                entityType: 'accounting_entry',
                entityId: aid,
                deletedAt: nowIso,
              });
            }
          }
          showToast(t('inventory.toastMovementDeleted'));
        } catch (err: any) {
          if (!isOfflineNetworkError(err)) throw err;
          handledOffline = true;
          if (mov.referenceType === 'invoice' && mov.referenceId && mov.itemId) {
            const linkedInv = invoicesRef.current.find((inv) => inv.id === mov.referenceId);
            const isNonDeductible =
              !linkedInv || linkedInv.status === 'draft' || linkedInv.docType === 'estimate';
            if (isNonDeductible) {
              const paired = inventoryMovementsRef.current.filter(
                (m) =>
                  m.referenceType === 'invoice' &&
                  m.referenceId === mov.referenceId &&
                  m.itemId === mov.itemId
              );
              if (paired.length > 0) {
                deletedIds = paired.map((m) => m.id);
              }
            }
          }
          await enqueueOfflineOp({
            workspaceKey: cacheKey,
            authMode: user.authMode,
            kind: 'delete_inventory_movement',
            targetId: mov.id,
          });
          setPendingSyncCount((c) => c + 1);
          showToast(t('pwa.savedOffline'));
        }
        const delIdSet = new Set(deletedIds);
        const removedRows = inventoryMovementsRef.current.filter((m) => delIdSet.has(m.id));
        const combinedDelta = roundStockQtyLocal(
          removedRows.reduce((sum, m) => sum + Number(m.quantityDelta || 0), 0)
        );
        const nextMovements = inventoryMovementsRef.current.filter((m) => !delIdSet.has(m.id));
        const nextItems =
          Math.abs(combinedDelta) >= 0.0001
            ? itemsRef.current.map((it) =>
                it.id === mov.itemId
                  ? {
                      ...it,
                      stockQty: roundStockQtyLocal(Number(it.stockQty ?? 0) - combinedDelta),
                    }
                  : it
              )
            : itemsRef.current;
        const nextEntries = accountingEntriesRef.current.filter(
          (e) =>
            !deletedAccIdSet.has(e.id) &&
            (!e.linkedMovementId || !delIdSet.has(e.linkedMovementId))
        );
        setInventoryMovements(nextMovements);
        setItems(nextItems);
        setAccountingEntries(nextEntries);
        persistWorkspaceCache(user, {
          inventoryMovements: nextMovements,
          items: nextItems,
          accountingEntries: nextEntries,
        });
      } else if (deleteTarget.kind === 'accountingEntry') {
        const entry = deleteTarget.item;
        try {
          if (user.authMode === 'mobile') {
            await apiClient.deleteAccountingEntry(entry.id);
          } else {
            await supabaseClient.deleteAccountingEntry(entry.id);
            pendingDeletes.push({
              entityType: 'accounting_entry',
              entityId: entry.id,
              deletedAt: nowIso,
            });
          }
          showToast(t('accounting.toastDeleted'));
        } catch (err: any) {
          if (!isOfflineNetworkError(err)) throw err;
          await enqueueOfflineOp({
            workspaceKey: cacheKey,
            authMode: user.authMode,
            kind: 'delete_accounting_entry',
            targetId: entry.id,
          });
          setPendingSyncCount((c) => c + 1);
          showToast(t('pwa.savedOffline'));
        }
        const nextEntries = accountingEntries.filter((e) => e.id !== entry.id);
        setAccountingEntries(nextEntries);
        persistWorkspaceCache(user, { accountingEntries: nextEntries });
      }
      setDeleteTarget(null);
      if (isOnline && !handledOffline) {
        await refreshData();
        void triggerBackgroundSync(user, pendingDeletes);
      }
    } catch (err: any) {
      showToast(err?.message || 'Delete failed.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveStaff = async (input: StaffInput, id?: string) => {
    if (!user) return;
    if (user.authMode === 'mobile') {
      await apiClient.saveStaff(input, id);
    } else {
      const saved = await supabaseClient.saveStaff(input, user.name, id);
      const accessToken = await getSupabaseAccessToken().catch(() => '');
      if (accessToken) {
        await syncCloudCredentialsToServer(accessToken, {
          action: 'upsert_staff',
          ownerName: user.name,
          staff: { ...input, id: saved.id },
        });
      }
    }
    await refreshData();
    void triggerBackgroundSync(user);
    showToast(id ? t('toast.staffUpdated') : t('toast.staffAdded'));
  };

  const handleToggleStaffStatus = async (member: StaffMember) => {
    if (!user) return;
    const nextStatus = member.status === 'active' ? 'disabled' : 'active';
    await handleSaveStaff(
      {
        name: member.name,
        email: member.email,
        mobileNumber: member.mobileNumber,
        role: member.role,
        dataScope: member.dataScope || 'all',
        status: nextStatus,
      },
      member.id
    );
  };

  const handleSaveBackupLogin = async (mobileNumber: string, password: string) => {
    if (!user || user.authMode !== 'supabase') {
      throw new Error('Supabase Cloud sign-in session required.');
    }
    const accessToken = await getSupabaseAccessToken();
    if (!accessToken) {
      throw new Error('Supabase Cloud sign-in session required.');
    }
    const res = await syncCloudCredentialsToServer(accessToken, {
      action: 'owner_credentials',
      ownerName: user.name,
      mobileNumber,
      password,
    });
    if (!res.ok) {
      throw new Error(res.error || 'Failed to save backup login credentials.');
    }
    let nextUser = user;
    if (mobileNumber.trim()) {
      const updated = await supabaseClient.updateSettings({
        name: user.name,
        mobileNumber: mobileNumber.trim(),
        defaultCurrency: user.defaultCurrency,
        defaultTemplate: user.defaultTemplate,
        invoicePrefix: user.invoicePrefix,
        defaultTaxRate: user.defaultTaxRate,
        whatsappMessageTemplate: user.whatsappMessageTemplate,
      });
      nextUser = updated;
      setUser(updated);
    }
    // Immediately sync all Supabase Cloud data & staff to SQLite so mobile login sees identical data
    const syncRes = await runTwoWayWorkspaceSync(accessToken, supabaseClient, nextUser);
    if (syncRes.ok && syncRes.linked) {
      setLastSyncedAt(new Date().toLocaleTimeString());
      setPresenceSyncVersion((v) => v + 1);
      if (syncRes.pulledToCloud > 0 || syncRes.deletedFromCloud > 0) {
        await refreshData();
      }
    }
    showToast(t('toast.backupLoginSaved'));
  };

  const handleUpdateSettings = async (input: {
    name: string;
    email?: string;
    mobileNumber?: string;
    defaultCurrency: CurrencyCode;
    defaultTemplate: TemplateId;
    invoicePrefix: string;
    defaultTaxRate: number;
    whatsappMessageTemplate?: string;
  }) => {
    if (!user) return;
    if (user.authMode === 'mobile') {
      const updated = await apiClient.updateSettings(input);
      setUser(updated);
      setDisplayCurrency(updated.defaultCurrency);
      showToast(t('toast.prefsSaved'));
      return;
    }

    const nextMobile =
      input.mobileNumber !== undefined ? input.mobileNumber : user.mobileNumber;
    const updated = await supabaseClient.updateSettings({
      ...input,
      mobileNumber: nextMobile,
    });
    if (nextMobile && nextMobile !== user.mobileNumber) {
      const token = await getSupabaseAccessToken();
      if (token) {
        await syncCloudCredentialsToServer(token, {
          action: 'owner_credentials',
          ownerName: updated.name,
          mobileNumber: nextMobile,
        }).catch(() => {});
      }
    }
    setUser(updated);
    setDisplayCurrency(updated.defaultCurrency);
    showToast(t('toast.prefsSaved'));
  };

  const handleSeedSample = async () => {
    if (!user) return;
    try {
      if (user.authMode === 'mobile') {
        await apiClient.seedSampleData();
      } else {
        await supabaseClient.seedSampleData(displayCurrency);
      }
      await refreshData();
      void triggerBackgroundSync(user);
      showToast(t('toast.sampleLoaded'));
    } catch (err: any) {
      showToast(err?.message || 'Failed to load sample data.', 'error');
    }
  };

  const handleResetAllData = async () => {
    if (!user) return;
    try {
      if (user.authMode === 'mobile') {
        await apiClient.resetAllData();
      } else {
        await supabaseClient.resetAllData();
      }
      setSelectedInvoiceIds([]);
      setFilters(DEFAULT_FILTERS);
      setInvoicePage(1);
      await refreshData(true);
      showToast(t('toast.dataReset'));
    } catch (err: any) {
      showToast(err?.message || 'Failed to reset data.', 'error');
    }
  };

  const handleExportBackup = () => {
    const payload: WorkspaceBackupPayload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      profiles,
      clients,
      items,
      invoices,
      inventoryMovements,
      accountingEntries,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `invoice-maker-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(t('toast.backupExported'));
  };

  const restoreParsedWorkspaceBackup = useCallback(
    async (parsed: Partial<WorkspaceBackupPayload>) => {
      const cur = userRef.current;
      if (!cur || !parsed || typeof parsed !== 'object') {
        throw new Error(t('toast.backupInvalid'));
      }
      const res =
        cur.authMode === 'mobile'
          ? await apiClient.restoreBackup(parsed)
          : await supabaseClient.restoreBackup(parsed);
      await refreshData(true);
      void triggerBackgroundSync(cur);
      return res.counts;
    },
    [apiClient, supabaseClient, refreshData, triggerBackgroundSync, t]
  );

  const handleRestoreBackup = async (file: File) => {
    if (!user) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<WorkspaceBackupPayload>;
      const counts = await restoreParsedWorkspaceBackup(parsed);
      showToast(
        t('toast.backupRestored', {
          invoices: counts.invoices,
          clients: counts.clients,
        })
      );
    } catch (err: any) {
      showToast(err?.message || t('toast.backupInvalid'), 'error');
    }
  };

  const openCreateInvoice = (type: DocumentType = 'invoice') => {
    setEditingInvoice(null);
    setBuilderDocType(type);
    setInvoiceModalOpen(true);
  };

  const viewingInvoice = useMemo(
    () => (viewingInvoiceId ? invoiceById.get(viewingInvoiceId) || null : null),
    [invoiceById, viewingInvoiceId]
  );
  const collectingInvoice = useMemo(
    () => (collectingInvoiceId ? invoiceById.get(collectingInvoiceId) || null : null),
    [invoiceById, collectingInvoiceId]
  );
  const collectingBulkClient = useMemo(
    () => (collectingBulkClientId ? clientById.get(collectingBulkClientId) || null : null),
    [clientById, collectingBulkClientId]
  );
  const receiptInvoice = useMemo(() => {
    if (!viewingReceipt) return null;
    return (
      invoiceById.get(viewingReceipt.invoiceId) ||
      viewingReceipt.fallbackInvoice ||
      null
    );
  }, [invoiceById, viewingReceipt]);
  const statementClient = useMemo(
    () => (statementClientId ? clientById.get(statementClientId) || null : null),
    [clientById, statementClientId]
  );

  const safeInvoicePage = Math.min(
    invoicePage,
    Math.max(1, Math.ceil(filteredInvoices.length / pageSize))
  );
  const pagedInvoices = filteredInvoices.slice(
    (safeInvoicePage - 1) * pageSize,
    safeInvoicePage * pageSize
  );

  const pageSizeSelectOptions = useMemo(
    () =>
      PAGE_SIZE_OPTIONS.map((size) => ({
        value: String(size),
        label: t('pagination.perPage', {
          count: lang === 'bn' ? toBengaliDigits(size) : size,
        }),
      })),
    [lang, t]
  );

  if (setupStatus && (setupGuideManualOpen || (!setupStatus.ready && !setupSkipped))) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#070709] flex items-center justify-center">
            <div className="w-8 h-8 rounded-full border-2 border-[#1677FF] border-t-transparent animate-spin" />
          </div>
        }
      >
        <SetupGuideScreen
          status={setupStatus}
          openedFromSettings={setupGuideManualOpen && Boolean(user)}
          onRecheck={() => fetchServerSetupStatus(true)}
          onContinue={handleContinueFromSetupGuide}
        />
      </Suspense>
    );
  }

  if (!authReady || !setupStatusLoaded) {
    return (
      <div className="min-h-screen bg-[#070709] flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-[#1677FF] border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!user || passwordRecoveryMode) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#070709] flex items-center justify-center">
            <div className="w-8 h-8 rounded-full border-2 border-[#1677FF] border-t-transparent animate-spin" />
          </div>
        }
      >
        <AuthScreen
          onMobileAuthSuccess={handleMobileAuthSuccess}
          onSupabaseAuthSuccess={enterSupabaseWorkspace}
          onClientPortalLogin={onClientPortalLogin}
          recoveryMode={passwordRecoveryMode}
          onPasswordResetComplete={async (accessToken, sessionUser) => {
            passwordRecoveryRef.current = false;
            setPasswordRecoveryMode(false);
            if (accessToken) {
              await enterSupabaseWorkspace(accessToken, sessionUser);
            }
          }}
          onCancelRecovery={() => {
            passwordRecoveryRef.current = false;
            setPasswordRecoveryMode(false);
            if (typeof window !== 'undefined') {
              window.history.replaceState(null, '', '/');
            }
          }}
          showLocalModeGuideLink={Boolean(setupStatus && !setupStatus.ready)}
          onOpenSetupGuide={() => {
            void fetchServerSetupStatus(true);
            setSetupGuideManualOpen(true);
          }}
        />
      </Suspense>
    );
  }

  const isOwner = user.role === 'owner';
  const canManage = user.role === 'owner' || user.role === 'manager';

  const statusTabs: { id: 'all' | 'due' | InvoiceStatus; label: string }[] = [
    { id: 'all', label: t('status.all') },
    { id: 'paid', label: t('status.paid') },
    { id: 'partial', label: t('status.partial') },
    { id: 'unpaid', label: t('status.unpaid') },
    { id: 'draft', label: t('status.draft') },
  ];

  return (
    <div className="min-h-screen bg-[#070709] flex md:p-2.5 lg:p-3 pb-16 md:pb-3">
      <Sidebar
        active={activeNav}
        onChange={(section) => {
          setInvoiceModalOpen(false);
          setActiveNav(section);
        }}
        onLogout={handleLogout}
        showStaff={isOwner}
        showAccounting={canManage}
      />

      <main className="flex-1 min-w-0 bg-white md:rounded-[28px] px-3.5 py-5 sm:px-5 lg:px-6 xl:px-8 sm:py-7 overflow-x-clip shadow-2xl">

        {invoiceModalOpen ? (
          <Suspense
            fallback={
              <div className="py-20 flex items-center justify-center">
                <div className="w-7 h-7 rounded-full border-2 border-[#1677FF] border-t-transparent animate-spin" />
              </div>
            }
          >
            <InvoiceBuilderModal
              open={invoiceModalOpen}
              editingInvoice={editingInvoice}
              initialDocType={builderDocType}
              profiles={profiles}
              clients={clients}
              items={items}
              defaultCurrency={displayCurrency}
              defaultTemplate={user.defaultTemplate}
              invoicePrefix={user.invoicePrefix}
              defaultTaxRate={user.defaultTaxRate}
              existingCount={invoices.length}
              onClose={() => setInvoiceModalOpen(false)}
              onSave={handleSaveInvoice}
              onQuickCreateClient={() => {
                setEditingClient(null);
                setClientModalOpen(true);
              }}
              onQuickCreateProfile={() => {
                if (!canManage) return;
                setEditingProfile(null);
                setProfileModalOpen(true);
              }}
            />
          </Suspense>
        ) : (
          <>
        {/* HOME DASHBOARD VIEW */}
        {activeNav === 'home' && (
          <div className="space-y-7">
            <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 lg:gap-4">
              <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 tracking-tight whitespace-nowrap shrink-0">
                {t('app.name')}
              </h1>

              <div className="flex-1 min-w-0 flex items-center lg:justify-start">
                {onlineMembers.length > 0 && (
                  <div
                    aria-label={t('presence.onlineAria')}
                    className="inline-flex items-center gap-2.5 px-3 py-1.5 rounded-full bg-[#F8FAFC] border border-slate-200/80 max-w-full overflow-x-auto"
                  >
                    {onlineMembers.map((member, idx) => (
                      <React.Fragment key={`${member.userId}-${member.name}`}>
                        {idx > 0 && <span className="w-px h-3 bg-slate-200 shrink-0" />}
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0">
                          <span className="w-2 h-2 rounded-full bg-[#16A34A] shrink-0" />
                          <span className="max-w-[130px] truncate">{member.name}</span>
                        </span>
                      </React.Fragment>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap xl:flex-nowrap shrink-0 lg:justify-end">
                <FilterPopover
                  filters={filters}
                  clients={clients}
                  currency={displayCurrency}
                  onApply={(patch) => {
                    setFilters((prev) => ({ ...prev, ...patch }));
                    setInvoicePage(1);
                  }}
                />

                <div className="relative w-full sm:w-48 lg:w-44 xl:w-52 2xl:w-60">
                  <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={filters.search}
                    onChange={(e) => {
                      setFilters((prev) => ({ ...prev, search: e.target.value }));
                      setInvoicePage(1);
                    }}
                    placeholder={t('common.search')}
                    className="w-full pl-10 pr-4 py-2.5 rounded-full bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none transition-colors"
                  />
                </div>

                <PWAInstallButton compact />

                <LanguageSwitcher compact />

                <PrettySelect
                  value={displayCurrency}
                  onChange={(next) => setDisplayCurrency(next as CurrencyCode)}
                  ariaLabel={t('builder.currency')}
                  align="right"
                  showTriggerDot
                  triggerClassName="px-3.5 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-xs font-bold text-slate-700 whitespace-nowrap"
                  options={(Object.keys(CURRENCY_META) as CurrencyCode[]).map((code) => ({
                    value: code,
                    label: CURRENCY_META[code].label,
                  }))}
                />

                <button
                  type="button"
                  onClick={() => openCreateInvoice('invoice')}
                  className="inline-flex items-center gap-2 px-4 xl:px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-sm font-semibold transition-colors shadow-xs cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  {t('common.createInvoice')}
                </button>
              </div>
            </header>

            {/* 5-Card KPI & Quick Manual Action Strip */}
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5 xl:gap-4">
              {/* Card 1: Overall */}
              <div
                onClick={() => {
                  setFilters((prev) => ({ ...prev, status: 'all' }));
                  setActiveNav('invoices');
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    setFilters((prev) => ({ ...prev, status: 'all' }));
                    setActiveNav('invoices');
                  }
                }}
                className="rounded-[24px] bg-[#1677FF] text-white p-4 xl:p-5 flex flex-col justify-between min-h-[185px] xl:min-h-[205px] hover:bg-[#126AE8] transition-colors cursor-pointer group"
              >
                <div className="flex items-center justify-between">
                  <div className="w-10 h-10 xl:w-11 xl:h-11 rounded-full bg-white/20 flex items-center justify-center">
                    <Coins className="w-5 h-5 text-white" />
                  </div>
                  <ArrowUpRight className="w-5 h-5 text-white/90 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                </div>

                <div className="my-3 xl:my-4">
                  <p className="text-lg xl:text-xl font-bold tracking-tight">{t('kpi.overall')}</p>
                  <p className="text-xs text-blue-100 mt-1">{t('kpi.totalAmount')}</p>
                  <p className="text-xl lg:text-[22px] xl:text-[24px] 2xl:text-[26px] font-extrabold font-mono tabular-nums tracking-tight mt-0.5 truncate">
                    {formatMoney(summary.overallAmount, displayCurrency)}
                  </p>
                </div>

                <div className="flex items-center justify-between text-xs text-blue-100">
                  <span>{t('kpi.noOfInvoices')}</span>
                  <span className="text-base font-bold text-white font-mono tabular-nums">
                    {summary.overallCount}
                  </span>
                </div>
              </div>

              {/* Card 2: Paid */}
              <div
                onClick={() => {
                  setFilters((prev) => ({ ...prev, status: 'paid' }));
                  setActiveNav('invoices');
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    setFilters((prev) => ({ ...prev, status: 'paid' }));
                    setActiveNav('invoices');
                  }
                }}
                className="rounded-[24px] bg-[#F4F5F7] text-slate-900 p-4 xl:p-5 flex flex-col justify-between min-h-[185px] xl:min-h-[205px] hover:bg-[#ECEEF2] transition-colors cursor-pointer group"
              >
                <div className="flex items-center justify-between">
                  <div className="w-10 h-10 xl:w-11 xl:h-11 rounded-full bg-white flex items-center justify-center">
                    <BadgeCheck className="w-5 h-5 text-[#16A34A]" />
                  </div>
                  <ArrowUpRight className="w-5 h-5 text-slate-700 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                </div>

                <div className="my-3 xl:my-4">
                  <p className="text-lg xl:text-xl font-bold tracking-tight text-slate-900">{t('kpi.paid')}</p>
                  <p className="text-xs text-slate-500 mt-1">{t('kpi.totalAmount')}</p>
                  <p className="text-xl lg:text-[22px] xl:text-[24px] 2xl:text-[26px] font-extrabold font-mono tabular-nums tracking-tight text-[#16A34A] mt-0.5 truncate">
                    {formatMoney(summary.paidAmount, displayCurrency)}
                  </p>
                </div>

                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{t('kpi.noOfInvoices')}</span>
                  <span className="text-base font-bold text-slate-900 font-mono tabular-nums">
                    {summary.paidCount}
                  </span>
                </div>
              </div>

              {/* Card 3: Unpaid */}
              <div
                onClick={() => {
                  setFilters((prev) => ({ ...prev, status: 'due' }));
                  setActiveNav('invoices');
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    setFilters((prev) => ({ ...prev, status: 'due' }));
                    setActiveNav('invoices');
                  }
                }}
                className="rounded-[24px] bg-[#F4F5F7] text-slate-900 p-4 xl:p-5 flex flex-col justify-between min-h-[185px] xl:min-h-[205px] hover:bg-[#ECEEF2] transition-colors cursor-pointer group"
              >
                <div className="flex items-center justify-between">
                  <div className="w-10 h-10 xl:w-11 xl:h-11 rounded-full bg-white flex items-center justify-center">
                    <CircleDollarSign className="w-5 h-5 text-[#DC2626]" />
                  </div>
                  <ArrowUpRight className="w-5 h-5 text-slate-700 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                </div>

                <div className="my-3 xl:my-4">
                  <p className="text-lg xl:text-xl font-bold tracking-tight text-slate-900">
                    {t('kpi.unpaid')}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">{t('kpi.totalAmount')}</p>
                  <p className="text-xl lg:text-[22px] xl:text-[24px] 2xl:text-[26px] font-extrabold font-mono tabular-nums tracking-tight text-[#DC2626] mt-0.5 truncate">
                    {formatMoney(summary.unpaidAmount, displayCurrency)}
                  </p>
                </div>

                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{t('kpi.noOfInvoices')}</span>
                  <span className="text-base font-bold text-slate-900 font-mono tabular-nums">
                    {summary.unpaidCount}
                  </span>
                </div>
              </div>

              {/* Card 4: Net Profit */}
              <div
                onClick={() => {
                  if (canManage) setActiveNav('accounting');
                }}
                role={canManage ? 'button' : undefined}
                tabIndex={canManage ? 0 : undefined}
                onKeyDown={(e) => {
                  if (canManage && (e.key === 'Enter' || e.key === ' ')) {
                    setActiveNav('accounting');
                  }
                }}
                className={`rounded-[24px] bg-[#F4F5F7] text-slate-900 p-4 xl:p-5 flex flex-col justify-between min-h-[185px] xl:min-h-[205px] transition-colors ${
                  canManage ? 'hover:bg-[#ECEEF2] cursor-pointer group' : ''
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="w-10 h-10 xl:w-11 xl:h-11 rounded-full bg-white flex items-center justify-center">
                    {summary.netProfit >= 0 ? (
                      <TrendingUp className="w-5 h-5 text-[#059669]" />
                    ) : (
                      <TrendingDown className="w-5 h-5 text-[#DC2626]" />
                    )}
                  </div>
                  {canManage && (
                    <ArrowUpRight className="w-5 h-5 text-slate-700 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
                  )}
                </div>

                <div className="my-3 xl:my-4">
                  <p className="text-lg xl:text-xl font-bold tracking-tight text-slate-900">
                    {summary.netProfit >= 0 ? t('kpi.netProfit') : t('kpi.netLoss')}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 truncate">
                    {summary.includesOperatingExpenses
                      ? t('kpi.afterCostAndExp')
                      : t('kpi.afterItemCost')}
                  </p>
                  <p
                    className={`text-xl lg:text-[22px] xl:text-[24px] 2xl:text-[26px] font-extrabold font-mono tabular-nums tracking-tight mt-0.5 truncate ${
                      summary.netProfit >= 0 ? 'text-[#059669]' : 'text-[#DC2626]'
                    }`}
                  >
                    {summary.netProfit < 0
                      ? `-${formatMoney(Math.abs(summary.netProfit), displayCurrency)}`
                      : formatMoney(summary.netProfit, displayCurrency)}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="truncate">
                    {summary.includesOperatingExpenses ? t('kpi.costAndExp') : t('kpi.itemCost')}
                  </span>
                  <span className="text-sm font-bold text-slate-900 font-mono tabular-nums whitespace-nowrap">
                    {formatMoney(summary.totalCost, displayCurrency)}
                  </span>
                </div>
              </div>

              {/* Card 5: Obsidian Black Quick Manual Action Card */}
              <div className="rounded-[24px] bg-[#08090C] text-white p-4 xl:p-5 flex flex-col items-center justify-center text-center min-h-[185px] xl:min-h-[205px] sm:col-span-2 lg:col-span-2 xl:col-span-1">
                <div className="w-11 h-11 xl:w-12 xl:h-12 rounded-2xl bg-[#1677FF] flex items-center justify-center mb-3 shadow-lg shadow-blue-600/30">
                  <FilePlus2 className="w-5 h-5 xl:w-6 xl:h-6 text-white" />
                </div>
                <p className="text-xs xl:text-sm font-semibold text-white leading-snug max-w-[205px] mb-3.5 xl:mb-4">
                  {t('kpi.quickTitle')}
                </p>
                <div className="flex items-center justify-center flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => openCreateInvoice('invoice')}
                    className="px-3.5 xl:px-4 py-2 rounded-full bg-white hover:bg-slate-100 text-slate-900 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {t('kpi.newInvoice')}
                  </button>
                  <button
                    type="button"
                    onClick={() => openCreateInvoice('estimate')}
                    className="px-3 xl:px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {t('kpi.estimate')}
                  </button>
                </div>
              </div>
            </section>

            {/* Due Customer List */}
            <DueCustomerList
              rows={dueCustomerRows}
              totalDueAmount={summary.unpaidAmount}
              displayCurrency={displayCurrency}
              onViewInvoice={(inv) => setViewingInvoiceId(inv.id)}
              onCollectPayment={(inv) => setCollectingInvoiceId(inv.id)}
              onCollectBulkPayment={(cid) => setCollectingBulkClientId(cid)}
              onOpenClientStatement={(cid) => setStatementClientId(cid)}
              onFilterDueInvoices={() => {
                setFilters((prev) => ({ ...prev, status: 'due' }));
                setInvoicePage(1);
              }}
            />

            {/* Segmented Filter Tabs + Black Filters Popover */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                data-status-tabs="true"
                className="inline-flex flex-wrap sm:flex-nowrap items-center p-1 rounded-2xl sm:rounded-full bg-[#1677FF] max-w-full"
              >
                {statusTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilters((prev) => ({ ...prev, status: tab.id }))}
                    className={`px-4 sm:px-5 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      filters.status === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-white/95 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                {canManage && selectedInvoiceIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setDeleteTarget({ kind: 'bulkInvoices', ids: selectedInvoiceIds })
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-red-50 hover:bg-red-100 text-red-600 text-xs font-bold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {t('filter.deleteSelected', { count: selectedInvoiceIds.length })}
                  </button>
                )}

                <button
                  type="button"
                  role="switch"
                  aria-checked={stripedRows}
                  onClick={() => setStripedRows(!stripedRows)}
                  title={t('settings.stripedRowsDesc')}
                  className={`inline-flex items-center gap-2 px-3.5 py-2.5 rounded-full text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    stripedRows
                      ? 'bg-[#EBF2FF] text-[#1677FF] hover:bg-[#DCE9FF]'
                      : 'bg-[#F4F5F7] text-slate-600 hover:bg-slate-200/80'
                  }`}
                >
                  <Rows3 className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('settings.stripedRowsShort')}</span>
                  <span
                    className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                      stripedRows ? 'bg-[#1677FF]' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                        stripedRows ? 'translate-x-3.5' : 'translate-x-0.5'
                      }`}
                    />
                  </span>
                </button>

                <PrettySelect
                  value={String(pageSize)}
                  onChange={(next) => {
                    setPageSize(Number(next));
                    setInvoicePage(1);
                  }}
                  ariaLabel={t('pagination.perPageAria')}
                  align="right"
                  showTriggerDot
                  triggerClassName="px-4 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-xs sm:text-sm font-semibold text-slate-800 whitespace-nowrap"
                  options={pageSizeSelectOptions}
                />
              </div>
            </div>

            {loadingData && invoices.length === 0 ? (
              <div className="space-y-3">
                {[1, 2, 3, 4].map((row) => (
                  <div key={row} className="h-14 rounded-2xl bg-[#F4F5F7] animate-pulse" />
                ))}
              </div>
            ) : (
              <>
                <InvoiceTable
                  invoices={pagedInvoices}
                  clients={clients}
                  profiles={profiles}
                  items={items}
                  inventoryMovements={inventoryMovements}
                  whatsappTemplate={user.whatsappMessageTemplate}
                  selectedIds={selectedInvoiceIds}
                  onToggleSelect={(id) =>
                    setSelectedInvoiceIds((prev) =>
                      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
                    )
                  }
                  onToggleSelectAll={(ids) =>
                    setSelectedInvoiceIds((prev) =>
                      ids.every((id) => prev.includes(id)) ? [] : ids
                    )
                  }
                  onViewDetails={(inv) => setViewingInvoiceId(inv.id)}
                  onEdit={(inv) => {
                    setEditingInvoice(inv);
                    setInvoiceModalOpen(true);
                  }}
                  onDelete={(inv) => setDeleteTarget({ kind: 'invoice', item: inv })}
                  onCopyLink={handleCopyInvoiceLink}
                  onCollectPayment={(inv) => setCollectingInvoiceId(inv.id)}
                  canDelete={canManage}
                  onCreateNew={() => openCreateInvoice('invoice')}
                  onLoadSample={canManage && invoices.length === 0 ? handleSeedSample : undefined}
                  emptyHasFilters={hasActiveFilters}
                  onClearFilters={() => {
                    setFilters(DEFAULT_FILTERS);
                    setInvoicePage(1);
                  }}
                />

                <PaginationBar
                  page={safeInvoicePage}
                  pageSize={pageSize}
                  total={filteredInvoices.length}
                  onPageChange={setInvoicePage}
                />
              </>
            )}
          </div>
        )}

        {/* FULL INVOICES VIEW */}
        {activeNav === 'invoices' && (
          <div className="space-y-7">
            <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex items-baseline gap-2.5">
                <h1 className="text-2xl sm:text-[28px] font-bold text-slate-900 tracking-tight">
                  {t('invoices.title')}
                </h1>
                <span className="text-sm text-slate-500 tabular-nums">
                  {t('invoices.totalCount', { count: filteredInvoices.length })}
                </span>
              </div>

              <div className="flex items-center gap-2.5 sm:gap-3 flex-wrap xl:flex-nowrap flex-1 lg:justify-end">
                <FilterPopover
                  filters={filters}
                  clients={clients}
                  currency={displayCurrency}
                  onApply={(patch) => {
                    setFilters((prev) => ({ ...prev, ...patch }));
                    setInvoicePage(1);
                  }}
                />

                <div className="relative flex-1 min-w-[180px] sm:max-w-xs">
                  <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={filters.search}
                    onChange={(e) => {
                      setFilters((prev) => ({ ...prev, search: e.target.value }));
                      setInvoicePage(1);
                    }}
                    placeholder={t('common.search')}
                    className="w-full pl-10 pr-4 py-2.5 rounded-full bg-[#F4F5F7] focus:bg-white border border-transparent focus:border-[#1677FF] text-sm outline-none transition-colors"
                  />
                </div>

                <LanguageSwitcher compact />

                <button
                  type="button"
                  onClick={() => openCreateInvoice('invoice')}
                  className="inline-flex items-center gap-2 px-4 xl:px-5 py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  {t('common.createInvoice')}
                </button>
              </div>
            </header>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                data-status-tabs="true"
                className="inline-flex flex-wrap sm:flex-nowrap items-center p-1 rounded-2xl sm:rounded-full bg-[#1677FF] max-w-full"
              >
                {statusTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setFilters((prev) => ({ ...prev, status: tab.id }));
                      setInvoicePage(1);
                    }}
                    className={`px-4 sm:px-5 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      filters.status === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-white/95 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                {canManage && selectedInvoiceIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setDeleteTarget({ kind: 'bulkInvoices', ids: selectedInvoiceIds })
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-red-50 hover:bg-red-100 text-red-600 text-xs font-bold cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {t('filter.deleteSelected', { count: selectedInvoiceIds.length })}
                  </button>
                )}

                <button
                  type="button"
                  role="switch"
                  aria-checked={stripedRows}
                  onClick={() => setStripedRows(!stripedRows)}
                  title={t('settings.stripedRowsDesc')}
                  className={`inline-flex items-center gap-2 px-3.5 py-2.5 rounded-full text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    stripedRows
                      ? 'bg-[#EBF2FF] text-[#1677FF] hover:bg-[#DCE9FF]'
                      : 'bg-[#F4F5F7] text-slate-600 hover:bg-slate-200/80'
                  }`}
                >
                  <Rows3 className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('settings.stripedRowsShort')}</span>
                  <span
                    className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                      stripedRows ? 'bg-[#1677FF]' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                        stripedRows ? 'translate-x-3.5' : 'translate-x-0.5'
                      }`}
                    />
                  </span>
                </button>

                <PrettySelect
                  value={String(pageSize)}
                  onChange={(next) => {
                    setPageSize(Number(next));
                    setInvoicePage(1);
                  }}
                  ariaLabel={t('pagination.perPageAria')}
                  align="right"
                  showTriggerDot
                  triggerClassName="px-4 py-2.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200/80 text-xs sm:text-sm font-semibold text-slate-800 whitespace-nowrap"
                  options={pageSizeSelectOptions}
                />
              </div>
            </div>

            <InvoiceTable
              invoices={pagedInvoices}
              clients={clients}
              profiles={profiles}
              items={items}
              inventoryMovements={inventoryMovements}
              whatsappTemplate={user.whatsappMessageTemplate}
              selectedIds={selectedInvoiceIds}
              onToggleSelect={(id) =>
                setSelectedInvoiceIds((prev) =>
                  prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
                )
              }
              onToggleSelectAll={(ids) =>
                setSelectedInvoiceIds((prev) =>
                  ids.every((id) => prev.includes(id)) ? [] : ids
                )
              }
              onViewDetails={(inv) => setViewingInvoiceId(inv.id)}
              onEdit={(inv) => {
                setEditingInvoice(inv);
                setInvoiceModalOpen(true);
              }}
              onDelete={(inv) => setDeleteTarget({ kind: 'invoice', item: inv })}
              onCopyLink={handleCopyInvoiceLink}
              onCollectPayment={(inv) => setCollectingInvoiceId(inv.id)}
              canDelete={canManage}
              onCreateNew={() => openCreateInvoice('invoice')}
              onLoadSample={canManage && invoices.length === 0 ? handleSeedSample : undefined}
              emptyHasFilters={hasActiveFilters}
              onClearFilters={() => {
                setFilters(DEFAULT_FILTERS);
                setInvoicePage(1);
              }}
            />

            <PaginationBar
              page={safeInvoicePage}
              pageSize={pageSize}
              total={filteredInvoices.length}
              onPageChange={setInvoicePage}
            />
          </div>
        )}

        <Suspense
          fallback={
            <div className="py-16 flex items-center justify-center">
              <div className="w-7 h-7 rounded-full border-2 border-[#1677FF] border-t-transparent animate-spin" />
            </div>
          }
        >
        {activeNav === 'clients' && (
          <ClientsView
            clients={clients}
            invoices={invoices}
            defaultCurrency={displayCurrency}
            canDelete={canManage}
            onAdd={() => {
              setEditingClient(null);
              setClientModalOpen(true);
            }}
            onView={(client) => setStatementClientId(client.id)}
            onCollectBulkPayment={(cid) => setCollectingBulkClientId(cid)}
            onCopyDirectPortalLink={handleCopyClientDirectPortalLink}
            onEdit={(client) => {
              setEditingClient(client);
              setClientModalOpen(true);
            }}
            onDelete={(client) => setDeleteTarget({ kind: 'client', item: client })}
            onNotify={(msg) => showToast(msg)}
          />
        )}

        {activeNav === 'profiles' && (
          <ProfilesView
            profiles={profiles}
            canManage={canManage}
            onAdd={() => {
              setEditingProfile(null);
              setProfileModalOpen(true);
            }}
            onView={(profile) =>
              setEntityDetail({
                title: profile.name,
                fields: [
                  { label: t('clients.fieldPhone'), value: profile.phoneNumber, mono: true },
                  { label: t('clients.fieldEmail'), value: profile.email },
                  { label: t('clients.fieldAddress'), value: profile.address },
                  { label: t('profiles.fieldTaxId'), value: profile.taxId, mono: true },
                  { label: t('profiles.fieldPayment'), value: profile.paymentNotes },
                ],
                relatedInvoices: invoices.filter((inv) => inv.profileId === profile.id),
              })
            }
            onEdit={(profile) => {
              setEditingProfile(profile);
              setProfileModalOpen(true);
            }}
            onDelete={(profile) => setDeleteTarget({ kind: 'profile', item: profile })}
          />
        )}

        {activeNav === 'items' && (
          <ItemsView
            items={items}
            currency={displayCurrency}
            canDelete={canManage}
            onToggleShowInInvoice={canManage ? handleToggleItemInvoiceVisibility : undefined}
            onAdd={() => {
              setEditingItem(null);
              setItemModalOpen(true);
            }}
            onView={(item) =>
              setEntityDetail({
                title: item.name,
                fields: [
                  {
                    label: t('items.colAmount'),
                    value: formatMoney(item.unitPrice, displayCurrency),
                    mono: true,
                  },
                  { label: t('items.fieldUnit'), value: item.unitLabel },
                  ...(item.sku
                    ? [{ label: t('items.fieldSku'), value: item.sku, mono: true }]
                    : []),
                  ...(item.category
                    ? [{ label: t('items.fieldCategory'), value: item.category }]
                    : []),
                  ...(Number(item.costPrice || 0) > 0
                    ? [
                        {
                          label: t('items.colCost'),
                          value: formatMoney(Number(item.costPrice || 0), displayCurrency),
                          mono: true,
                        },
                      ]
                    : []),
                  {
                    label: t('items.colStock'),
                    value: item.trackStock
                      ? `${Number(item.stockQty ?? 0)} ${item.unitLabel || ''}`
                      : t('items.untracked'),
                    mono: Boolean(item.trackStock),
                  },
                  { label: t('items.fieldDesc'), value: item.description },
                ],
              })
            }
            onEdit={(item) => {
              setEditingItem(item);
              setItemModalOpen(true);
            }}
            onDelete={(item) => setDeleteTarget({ kind: 'catalogItem', item })}
          />
        )}

        {activeNav === 'inventory' && (
          <InventoryView
            items={items}
            movements={inventoryMovements}
            currency={displayCurrency}
            canManage={canManage}
            onAdjustStock={handleAdjustInventory}
            onDeleteMovement={async (mov) =>
              setDeleteTarget({ kind: 'inventoryMovement', item: mov })
            }
            onEditItem={(item) => {
              setEditingItem(item);
              setItemModalOpen(true);
            }}
            onAddItem={() => {
              setEditingItem(null);
              setItemModalOpen(true);
            }}
            onQuickCreateItem={(data) => handleSaveItem(data)}
            onTransferStock={handleTransferInventory}
            onToggleShowInInvoice={canManage ? handleToggleItemInvoiceVisibility : undefined}
          />
        )}

        {activeNav === 'accounting' && (
          <AccountingView
            invoices={invoices}
            items={items}
            clients={clients}
            entries={accountingEntries}
            currency={displayCurrency}
            canAccess={canManage}
            onSaveEntry={handleSaveAccountingEntry}
            onDeleteEntry={(entry) => setDeleteTarget({ kind: 'accountingEntry', item: entry })}
            onOpenClientStatement={(clientId) => setStatementClientId(clientId)}
            onCollectInvoicePayment={(inv) => setCollectingInvoiceId(inv.id)}
            onCollectBulkPayment={(cid) => setCollectingBulkClientId(cid)}
            onViewInvoice={(inv) => setViewingInvoiceId(inv.id)}
          />
        )}

        {activeNav === 'staff' && isOwner && (
          <StaffView
            staff={staff}
            onAdd={() => {
              setEditingStaff(null);
              setStaffModalOpen(true);
            }}
            onEdit={(member) => {
              setEditingStaff(member);
              setStaffModalOpen(true);
            }}
            onToggleStatus={handleToggleStaffStatus}
            onDelete={(member) => setDeleteTarget({ kind: 'staff', item: member })}
          />
        )}

        {activeNav === 'templates' && (
          <TemplatesView
            defaultTemplate={user.defaultTemplate}
            sampleInvoice={invoices[0]}
            sampleProfile={
              invoices[0] ? profileById.get(invoices[0].profileId) : profiles[0]
            }
            sampleClient={
              invoices[0] ? clientById.get(invoices[0].clientId) : clients[0]
            }
            currency={displayCurrency}
            onSetDefault={async (tpl) => {
              await handleUpdateSettings({
                name: user.name,
                defaultCurrency: user.defaultCurrency,
                defaultTemplate: tpl,
                invoicePrefix: user.invoicePrefix,
                defaultTaxRate: user.defaultTaxRate,
                whatsappMessageTemplate: user.whatsappMessageTemplate,
              });
            }}
            onNotify={(msg) => showToast(msg)}
          />
        )}

        {activeNav === 'settings' && (
          <SettingsView
            user={user}
            dataCounts={{
              invoices: invoices.length,
              clients: clients.length,
              profiles: profiles.length,
              items: items.length,
            }}
            onSaveSettings={handleUpdateSettings}
            onSaveBackupLogin={
              isOwner && user.authMode === 'supabase' ? handleSaveBackupLogin : undefined
            }
            onLinkCloud={
              isOwner && user.authMode === 'mobile' ? handleLinkCloudAccount : undefined
            }
            onSyncNow={isOwner ? handleSyncNow : undefined}
            syncing={syncing}
            lastSyncedAt={lastSyncedAt}
            onChangePassword={
              user.authMode === 'mobile'
                ? async (curr, next) => {
                    await apiClient.changePassword(curr, next);
                    showToast(t('toast.passwordUpdated'));
                  }
                : undefined
            }
            onSeedSampleData={handleSeedSample}
            onExportBackup={handleExportBackup}
            onRestoreBackup={handleRestoreBackup}
            onRestoreParsedBackup={restoreParsedWorkspaceBackup}
            mobileToken={user.authMode === 'mobile' ? mobileToken : null}
            workspacePayload={{
              profiles,
              clients,
              items,
              invoices,
              inventoryMovements,
              accountingEntries,
            }}
            onNotify={showToast}
            onResetItemStockToZero={canManage ? handleResetItemStockToZero : undefined}
            onResetAllData={handleResetAllData}
            onOpenSetupGuide={
              isOwner
                ? () => {
                    void fetchServerSetupStatus(true);
                    setSetupGuideManualOpen(true);
                  }
                : undefined
            }
            onLogout={handleLogout}
          />
        )}
        </Suspense>
          </>
        )}
      </main>

      {/* Modals (lazy-loaded & mounted only when opened) */}
      <Suspense fallback={null}>
        {viewingInvoice && (
          <div className={viewingReceipt ? 'no-print' : undefined}>
            <InvoiceDetailsModal
              invoice={viewingInvoice}
              profile={
                viewingInvoice ? profileById.get(viewingInvoice.profileId) : undefined
              }
              client={
                viewingInvoice ? clientById.get(viewingInvoice.clientId) : undefined
              }
              whatsappTemplate={user.whatsappMessageTemplate}
              canManage={canManage}
              onClose={() => setViewingInvoiceId(null)}
              onEdit={(inv) => {
                setViewingInvoiceId(null);
                setEditingInvoice(inv);
                setInvoiceModalOpen(true);
              }}
              onStatusChange={handleStatusChange}
              onTemplateChange={handleInvoiceTemplateChange}
              onCollectPayment={(inv) => setCollectingInvoiceId(inv.id)}
              onViewReceipt={(inv, payment) =>
                setViewingReceipt({ invoiceId: inv.id, payment, fallbackInvoice: inv })
              }
              onDeletePayment={handleDeletePayment}
              onNotify={(msg) => showToast(msg)}
            />
          </div>
        )}

        {sharingInvoice && (
          <InvoiceShareModal
            invoice={sharingInvoice}
            profile={profileById.get(sharingInvoice.profileId)}
            client={clientById.get(sharingInvoice.clientId)}
            whatsappTemplate={user.whatsappMessageTemplate}
            onClose={() => setSharingInvoice(null)}
            onViewDetails={(inv) => {
              setSharingInvoice(null);
              setViewingInvoiceId(inv.id);
            }}
            onNotify={(msg) => showToast(msg)}
          />
        )}

        {clientModalOpen && (
          <ClientFormModal
            open={clientModalOpen}
            editing={editingClient}
            onClose={() => setClientModalOpen(false)}
            onSave={handleSaveClient}
          />
        )}

        {profileModalOpen && (
          <ProfileFormModal
            open={profileModalOpen}
            editing={editingProfile}
            onClose={() => setProfileModalOpen(false)}
            onSave={handleSaveProfile}
          />
        )}

        {itemModalOpen && (
          <ItemFormModal
            open={itemModalOpen}
            editing={editingItem}
            currency={displayCurrency}
            onClose={() => setItemModalOpen(false)}
            onSave={async (data, id) => {
              await handleSaveItem(data, id);
            }}
          />
        )}

        {staffModalOpen && (
          <StaffFormModal
            open={staffModalOpen}
            editing={editingStaff}
            authMode={user.authMode}
            onClose={() => setStaffModalOpen(false)}
            onSave={handleSaveStaff}
          />
        )}

        {entityDetail && (
          <EntityDetailModal
            title={entityDetail.title}
            fields={entityDetail.fields}
            relatedInvoices={entityDetail.relatedInvoices}
            whatsappUrl={entityDetail.whatsappUrl}
            onSelectInvoice={(inv) => setViewingInvoiceId(inv.id)}
            onClose={() => setEntityDetail(null)}
          />
        )}

        {deleteTarget && (
          <ConfirmDeleteModal
            title={
              deleteTarget.kind === 'bulkInvoices'
                ? t('delete.bulkTitle', { count: deleteTarget.ids.length })
                : t('delete.singleTitle', {
                    name:
                      deleteTarget.kind === 'invoice'
                        ? deleteTarget.item.invoiceNumber
                        : deleteTarget.kind === 'inventoryMovement'
                          ? deleteTarget.item.itemName
                          : deleteTarget.kind === 'accountingEntry'
                            ? deleteTarget.item.title
                            : deleteTarget.item.name,
                  })
            }
            message={
              deleteTarget.kind === 'inventoryMovement'
                ? (() => {
                    const mov = deleteTarget.item;
                    if (mov.referenceType === 'invoice') {
                      const linkedInv = mov.referenceId
                        ? invoices.find((inv) => inv.id === mov.referenceId)
                        : undefined;
                      const isNonDeductible =
                        !linkedInv || linkedInv.status === 'draft' || linkedInv.docType === 'estimate';
                      return isNonDeductible
                        ? t('inventory.deleteInvoicePairMovementConfirm')
                        : t('inventory.deleteInvoiceMovementConfirm');
                    }
                    return t('inventory.deleteMovementConfirm');
                  })()
                : deleteTarget.kind === 'accountingEntry'
                  ? t('accounting.deleteEntryConfirm')
                  : t('delete.message')
            }
            loading={deleting}
            onConfirm={handleConfirmDelete}
            onCancel={() => setDeleteTarget(null)}
          />
        )}

        {statementClient && (
          <div
            className={
              invoiceModalOpen
                ? 'hidden no-print'
                : viewingReceipt || collectingInvoice || collectingBulkClient || viewingInvoice
                  ? 'no-print'
                  : undefined
            }
          >
            <ClientStatementModal
              client={statementClient}
              invoices={invoices}
              profiles={profiles}
              defaultCurrency={displayCurrency}
              canManage={canManage}
              onClose={() => setStatementClientId(null)}
              onViewInvoice={(inv) => setViewingInvoiceId(inv.id)}
              onCollectPayment={(inv) => setCollectingInvoiceId(inv.id)}
              onCollectBulkPayment={(cid) => setCollectingBulkClientId(cid)}
              onCopyDirectPortalLink={handleCopyClientDirectPortalLink}
              onResetDirectPortalLink={canManage ? handleResetClientPortalLink : undefined}
              onViewReceipt={(inv, payment) =>
                setViewingReceipt({ invoiceId: inv.id, payment, fallbackInvoice: inv })
              }
              onDeletePayment={handleDeletePayment}
              onNotify={(msg) => showToast(msg)}
            />
          </div>
        )}

        {collectingInvoice && (
          <RecordPaymentModal
            invoice={collectingInvoice}
            onClose={() => setCollectingInvoiceId(null)}
            onSubmit={handleRecordPayment}
            onCompleted={(updatedInv, payment) => {
              setCollectingInvoiceId(null);
              setViewingReceipt({
                invoiceId: updatedInv.id,
                payment,
                fallbackInvoice: updatedInv,
              });
            }}
          />
        )}

        {collectingBulkClient && (
          <BulkPaymentModal
            client={collectingBulkClient}
            invoices={invoices}
            onClose={() => setCollectingBulkClientId(null)}
            onSubmit={handleRecordBulkPayment}
            onCompleted={(result) => {
              setCollectingBulkClientId(null);
              const firstInv = result.invoices[0];
              const firstPay = result.payments[0];
              if (firstInv && firstPay) {
                setViewingReceipt({
                  invoiceId: firstInv.id,
                  payment: firstPay,
                  fallbackInvoice: firstInv,
                });
              }
            }}
          />
        )}

        {viewingReceipt && receiptInvoice && (
          <PaymentReceiptModal
            invoice={receiptInvoice}
            payment={viewingReceipt.payment}
            allClientInvoices={invoices.filter((i) => i.clientId === receiptInvoice.clientId)}
            profile={profileById.get(receiptInvoice.profileId)}
            client={clientById.get(receiptInvoice.clientId)}
            onClose={() => setViewingReceipt(null)}
            onNotify={(msg) => showToast(msg)}
          />
        )}
      </Suspense>

      <OfflineSyncIndicator
        isOnline={isOnline}
        pendingCount={pendingSyncCount}
        syncingQueue={syncingOfflineQueue}
        onSyncPending={() => void refreshData()}
      />

      {toast && (
        <div className="no-print fixed bottom-20 md:bottom-6 right-6 z-50 flex items-center gap-3 px-4 py-3 rounded-2xl shadow-xl text-sm font-medium text-white bg-[#111216] border border-white/10">
          <span className={toast.tone === 'error' ? 'text-red-300' : 'text-white'}>{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label={t('common.close')}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}

function getPublicShareTokenFromPath(): string | null {
  if (typeof window === 'undefined') return null;
  const match = window.location.pathname.match(/^\/i\/([a-zA-Z0-9_-]{12,64})\/?$/);
  return match ? match[1] : null;
}

function getDirectClientPortalTokenFromPath(): string | null {
  if (typeof window === 'undefined') return null;
  const match = window.location.pathname.match(/^\/client\/([a-zA-Z0-9_-]{12,64})\/?$/i);
  return match ? match[1] : null;
}

function isClientPortalPath(): boolean {
  if (typeof window === 'undefined') return false;
  return /^\/client\/?$/i.test(window.location.pathname);
}

export default function App() {
  const publicShareToken = getPublicShareTokenFromPath();
  const [directClientPortalToken, setDirectClientPortalToken] = useState<string | null>(() =>
    getDirectClientPortalTokenFromPath()
  );
  const [clientPortalRoute, setClientPortalRoute] = useState<boolean>(() => isClientPortalPath());
  // Client portal session token stays strictly in React memory (never persisted to browser storage)
  const [clientPortalSession, setClientPortalSession] = useState<{
    token: string;
    statement: ClientPortalStatementPayload;
  } | null>(null);

  useEffect(() => {
    const handlePopState = () => {
      setClientPortalRoute(isClientPortalPath());
      setDirectClientPortalToken(getDirectClientPortalTokenFromPath());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const fallbackSpinner = (
    <div className="min-h-screen bg-[#F4F5F7] flex items-center justify-center">
      <div className="w-8 h-8 rounded-full border-2 border-[#1677FF] border-t-transparent animate-spin" />
    </div>
  );

  return (
    <ErrorBoundary>
      <LanguageProvider>
        {publicShareToken ? (
          <Suspense fallback={fallbackSpinner}>
            <PublicInvoicePage shareToken={publicShareToken} />
          </Suspense>
        ) : directClientPortalToken || clientPortalRoute || clientPortalSession ? (
          <Suspense fallback={fallbackSpinner}>
            <ClientPortalView
              initialSession={clientPortalSession}
              directPortalToken={directClientPortalToken}
              standalone={Boolean(clientPortalRoute || directClientPortalToken)}
              onSessionChange={(next) => {
                setClientPortalSession(next);
              }}
              onBackToStaffLogin={() => {
                setClientPortalSession(null);
                setDirectClientPortalToken(null);
                if (isClientPortalPath() || getDirectClientPortalTokenFromPath()) {
                  window.history.pushState(null, '', '/');
                  setClientPortalRoute(false);
                }
              }}
            />
          </Suspense>
        ) : (
          <InvoiceWorkspace
            onClientPortalLogin={(token, statement) => {
              setClientPortalSession({ token, statement });
            }}
          />
        )}
      </LanguageProvider>
    </ErrorBoundary>
  );
}
