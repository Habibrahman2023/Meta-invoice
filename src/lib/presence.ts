import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSupabaseAccessToken } from './supabase';
import { OnlineMember, UserAccount, UserRole } from '../types/invoice';

const ROLE_ORDER: Record<UserRole, number> = {
  owner: 0,
  manager: 1,
  staff: 2,
};

function sanitizeRole(raw: unknown): UserRole {
  if (raw === 'manager' || raw === 'staff') return raw;
  return 'owner';
}

export function useWorkspacePresence(
  user: UserAccount | null,
  mobileToken: string | null,
  syncVersion: number,
  onWorkspaceDeltaHint?: () => void
) {
  const [wsMembers, setWsMembers] = useState<OnlineMember[]>([]);
  const wsRef = useRef<WebSocket | null>(null);
  const manualLogoutRef = useRef(false);
  const deltaHintRef = useRef(onWorkspaceDeltaHint);
  deltaHintRef.current = onWorkspaceDeltaHint;

  const sendWsAuth = useCallback(
    async (ws: WebSocket) => {
      if (!user || ws.readyState !== WebSocket.OPEN) return;
      if (user.authMode === 'mobile') {
        ws.send(
          JSON.stringify({
            type: 'auth',
            token: mobileToken || undefined,
          })
        );
        return;
      }
      try {
        const accessToken = await getSupabaseAccessToken();
        if (accessToken && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'auth', accessToken }));
        }
      } catch {
        // Ignore transient token errors; reconnect will retry
      }
    },
    [user, mobileToken]
  );

  // Express WebSocket Presence (handles both Mobile & Supabase sessions with zero Supabase Realtime/DB load)
  useEffect(() => {
    if (!user) {
      setWsMembers([]);
      if (wsRef.current) {
        try {
          wsRef.current.close(1000, 'No user');
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
      return;
    }

    manualLogoutRef.current = false;
    let active = true;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let attempt = 0;

    const connect = () => {
      if (!active || manualLogoutRef.current) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws/presence`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        scheduleReconnect();
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        if (!active) {
          ws.close();
          return;
        }
        attempt = 0;
        void sendWsAuth(ws);
        if (pingTimer) clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25_000);
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const data = JSON.parse(String(event.data || '{}'));
          if (data?.type === 'presence:update' && Array.isArray(data.members)) {
            const cleaned: OnlineMember[] = data.members
              .filter((m: any) => typeof m?.name === 'string' && m.name.trim().length > 0)
              .map((m: any) => ({
                userId: String(m.userId || ''),
                name: String(m.name).trim(),
                role: sanitizeRole(m.role),
              }));
            setWsMembers(cleaned);
          } else if (data?.type === 'workspace:delta_hint') {
            deltaHintRef.current?.();
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (active && !manualLogoutRef.current) {
          setWsMembers([]);
          scheduleReconnect();
        }
      };

      ws.onerror = () => {
        // Error triggers onclose automatically
      };
    };

    const scheduleReconnect = () => {
      if (!active || manualLogoutRef.current) return;
      attempt = Math.min(attempt + 1, 5);
      const delayMs = Math.min(15_000, 2000 * attempt);
      reconnectTimer = setTimeout(connect, delayMs);
    };

    connect();

    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pingTimer) clearInterval(pingTimer);
      const current = wsRef.current;
      wsRef.current = null;
      if (current) {
        try {
          if (current.readyState === WebSocket.OPEN) {
            current.send(JSON.stringify({ type: 'logout' }));
          }
          current.close(1000, 'Unmount');
        } catch {
          // ignore
        }
      }
    };
  }, [user?.id, user?.authMode, user?.name, user?.role, sendWsAuth]);

  // Re-authenticate WS right after two-way sync finishes so Supabase users bind to workspace room
  useEffect(() => {
    if (!user || !syncVersion) return;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      void sendWsAuth(ws);
    }
  }, [syncVersion, user, sendWsAuth]);

  const notifyPresenceLogout = useCallback(() => {
    manualLogoutRef.current = true;
    const ws = wsRef.current;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'logout' }));
        }
        ws.close(1000, 'Signed out');
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setWsMembers([]);
  }, []);

  const onlineMembers = useMemo(() => {
    const merged = new Map<string, OnlineMember>();
    for (const m of wsMembers) {
      const cleanName = m.name.trim();
      if (!cleanName) continue;
      const dedupeKey = `${cleanName.toLowerCase()}::${m.role}`;
      if (!merged.has(dedupeKey)) {
        merged.set(dedupeKey, { ...m, name: cleanName });
      }
    }
    return Array.from(merged.values()).sort(
      (a, b) =>
        ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    );
  }, [wsMembers]);

  return { onlineMembers, notifyPresenceLogout };
}
