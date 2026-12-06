import React, { useEffect, useState } from 'react';
import { CloudOff, Download, RefreshCw, Share, X } from 'lucide-react';
import { useLanguage } from '../lib/i18n';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { t } = useLanguage();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center gap-1.5 rounded-full bg-[#111216] hover:bg-slate-800 text-white font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          compact ? 'px-3.5 py-2 text-xs' : 'px-4 py-2.5 text-xs sm:text-sm'
        }`}
      >
        <Download className="w-3.5 h-3.5" />
        <span>{t('pwa.installApp')}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex items-center gap-1.5 rounded-full bg-[#F4F5F7] hover:bg-slate-200 text-slate-800 font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            compact ? 'px-3.5 py-2 text-xs' : 'px-4 py-2.5 text-xs sm:text-sm'
          }`}
        >
          <Share className="w-3.5 h-3.5 text-[#1677FF]" />
          <span>{t('pwa.installIOS')}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
            <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-slate-900">{t('pwa.iosTitle')}</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label={t('common.close')}
                  className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-sm text-slate-600 leading-relaxed">{t('pwa.iosSteps')}</p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full py-2.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-sm font-semibold cursor-pointer"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineSyncIndicator({
  isOnline,
  pendingCount,
  syncingQueue,
  onSyncPending,
}: {
  isOnline: boolean;
  pendingCount: number;
  syncingQueue: boolean;
  onSyncPending?: () => void;
}) {
  const { t } = useLanguage();

  if (isOnline && pendingCount === 0 && !syncingQueue) {
    return null;
  }

  return (
    <div
      className={`no-print fixed bottom-20 md:bottom-6 left-4 md:left-28 z-40 flex items-center gap-2.5 px-3.5 py-2 rounded-full shadow-lg text-xs font-semibold border ${
        !isOnline
          ? 'bg-amber-500 border-amber-400 text-white'
          : 'bg-[#111216] border-white/10 text-white'
      }`}
    >
      {!isOnline ? (
        <>
          <CloudOff className="w-3.5 h-3.5 shrink-0" />
          <span>
            {pendingCount > 0
              ? t('pwa.offlineWithPending', { count: pendingCount })
              : t('pwa.offlineMode')}
          </span>
        </>
      ) : (
        <>
          <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncingQueue ? 'animate-spin' : ''}`} />
          <span>
            {syncingQueue
              ? t('pwa.syncingPending', { count: pendingCount })
              : t('pwa.pendingSyncReady', { count: pendingCount })}
          </span>
          {!syncingQueue && onSyncPending && (
            <button
              type="button"
              onClick={onSyncPending}
              className="ml-1 px-2.5 py-0.5 rounded-full bg-[#1677FF] hover:bg-[#0E63E0] text-white text-[11px] font-bold cursor-pointer"
            >
              {t('pwa.syncNow')}
            </button>
          )}
        </>
      )}
    </div>
  );
}
