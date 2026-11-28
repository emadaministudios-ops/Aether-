import { useState, useEffect, useCallback } from 'react';
import { User } from 'firebase/auth';
import { LogOut } from 'lucide-react';
import { authenticatedFetch, initAuth, googleSignIn, logout } from './lib/firebase';
import {
  BrainPacket,
  ChatMessageRecord,
  MemoryStatePayload,
  PendingConfirmation,
  StrategyEvaluation,
} from './types/aether';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { ConfirmActionModal, ConfirmationRequest } from './components/ConfirmActionModal';
import { ConsoleView } from './components/ConsoleView';
import { MarketStrategyView } from './components/MarketStrategyView';
import { GoogleTasksView } from './components/GoogleTasksView';
import { MemoryLogsView } from './components/MemoryLogsView';

type ActiveTab = 'console' | 'strategy' | 'tasks' | 'memory';

async function parseApiJson<T = any>(res: Response): Promise<T> {
  const raw = await res.text();
  const contentType = res.headers.get('content-type') ?? '';
  if (!raw.trim()) {
    if (!res.ok) {
      throw new Error(`Server returned HTTP ${res.status} with an empty response.`);
    }
    return {} as T;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    if (contentType.includes('text/html') || raw.trimStart().toLowerCase().startsWith('<!doctype')) {
      const titleMatch = raw.match(/<title>([^<]+)<\/title>/i);
      const pageTitle = titleMatch ? ` (${titleMatch[1].trim()})` : '';
      throw new Error(
        `Backend API route returned HTML${pageTitle} instead of JSON (HTTP ${res.status}). Ensure the server is running and refresh the preview.`
      );
    }
    throw new Error(`Invalid server response (HTTP ${res.status}): ${raw.slice(0, 140)}`);
  }
}

function isWarmupOrTransientGateway(res: Response, bodyText: string): boolean {
  if (res.status === 502 || res.status === 503 || res.status === 504) {
    return true;
  }
  const lower = bodyText.toLowerCase();
  return (
    (res.headers.get('content-type')?.includes('text/html') || lower.trimStart().startsWith('<!doctype')) &&
    (lower.includes('starting server') || lower.includes('warmup'))
  );
}

async function apiFetchJson<T = any>(
  url: string,
  init?: RequestInit,
  maxAttempts = 5
): Promise<{ res: Response; data: T }> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const res = await authenticatedFetch(url, init);
      const raw = await res.text();

      if (isWarmupOrTransientGateway(res, raw) && attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 1200 + attempt * 500));
        continue;
      }

      if (!raw.trim()) {
        if (!res.ok) {
          throw new Error(`Server returned HTTP ${res.status} with an empty response.`);
        }
        return { res, data: {} as T };
      }

      try {
        const data = JSON.parse(raw) as T;
        return { res, data };
      } catch {
        const contentType = res.headers.get('content-type') ?? '';
        if (contentType.includes('text/html') || raw.trimStart().toLowerCase().startsWith('<!doctype')) {
          const titleMatch = raw.match(/<title>([^<]+)<\/title>/i);
          const pageTitle = titleMatch ? ` (${titleMatch[1].trim()})` : '';
          throw new Error(
            `Backend API route returned HTML${pageTitle} instead of JSON (HTTP ${res.status}). Ensure the server is running and refresh the preview.`
          );
        }
        throw new Error(`Invalid server response (HTTP ${res.status}): ${raw.slice(0, 140)}`);
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      const isNetworkOrWarmup =
        lastError.message.includes('Failed to fetch') ||
        lastError.message.includes('Starting Server');
      if (isNetworkOrWarmup && attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 1200 + attempt * 500));
        continue;
      }
      throw lastError;
    }
  }

  throw lastError ?? new Error('Request failed after retries.');
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('console');

  // Google Workspace Auth state (in-memory access token only)
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Backend state
  const [memoryState, setMemoryState] = useState<MemoryStatePayload | null>(null);
  const [optimisticMessages, setOptimisticMessages] = useState<ChatMessageRecord[]>([]);
  const [latestPacket, setLatestPacket] = useState<BrainPacket | null>(null);
  const [isThinking, setIsThinking] = useState(false);
  const [brainError, setBrainError] = useState<string | null>(null);
  const [pendingConfirmations, setPendingConfirmations] = useState<PendingConfirmation[]>([]);

  // Market & Strategy state
  const [evaluations, setEvaluations] = useState<StrategyEvaluation[]>([]);
  const [strategyLoading, setStrategyLoading] = useState(false);
  const [strategyError, setStrategyError] = useState<string | null>(null);

  // Confirmation modal state
  const [confirmRequest, setConfirmRequest] = useState<ConfirmationRequest | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [tasksRefreshSignal, setTasksRefreshSignal] = useState(0);

  const loadMemoryState = useCallback(async () => {
    try {
      const { res, data } = await apiFetchJson<MemoryStatePayload>('/api/memory/state', undefined, 4);
      if (!res.ok) return;
      setMemoryState(data);

      const lastAssistant = [...data.chatHistory]
        .reverse()
        .find((m) => m.role === 'assistant' && m.packet_json);
      if (lastAssistant?.packet_json) {
        try {
          setLatestPacket(JSON.parse(lastAssistant.packet_json));
        } catch {
          // ignore malformed historical packet
        }
      }
    } catch {
      // handled gracefully on next interaction
    }
  }, []);

  const loadMarketOverview = useCallback(async () => {
    setStrategyLoading(true);
    setStrategyError(null);
    try {
      const { res, data } = await apiFetchJson<any>('/api/market/overview', undefined, 4);
      if (!res.ok) {
        throw new Error(data?.error ?? 'Failed to load live market overview.');
      }
      const mapped: StrategyEvaluation[] = (data.items ?? []).map((item: any) => item.strategy);
      setEvaluations(mapped);
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        setStrategyError(data.errors.map((e: any) => `${e.symbol}: ${e.error}`).join(' · '));
      }
    } catch (err) {
      setStrategyError(err instanceof Error ? err.message : String(err));
    } finally {
      setStrategyLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = initAuth(
      (signedInUser, token) => {
        setUser(signedInUser);
        setAccessToken(token);
        setNeedsAuth(false);
      },
      (existingUser) => {
        setUser(existingUser);
        setAccessToken(null);
        setNeedsAuth(true);
      }
    );
    loadMemoryState();
    loadMarketOverview();
    return () => unsubscribe();
  }, [loadMemoryState, loadMarketOverview]);

  const handleGoogleLogin = async () => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setAccessToken(result.accessToken);
      setNeedsAuth(false);
      await authenticatedFetch('/api/integrations/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appName: 'google_tasks',
          status: 'connected',
          metadata: { email: result.user.email ?? 'signed-in' },
        }),
      });
      await loadMemoryState();
      await loadMarketOverview();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await authenticatedFetch('/api/integrations/google_tasks', { method: 'DELETE' });
    await logout();
    setUser(null);
    setAccessToken(null);
    setNeedsAuth(true);
    setMemoryState(null);
    setEvaluations([]);
    setLatestPacket(null);
    setPendingConfirmations([]);
  };

  const handleSendPrompt = async (prompt: string) => {
    const tempUserMsg: ChatMessageRecord = {
      id: -Date.now(),
      session_id: 'default',
      role: 'user',
      content: prompt,
      packet_json: null,
      created_at: new Date().toISOString(),
    };
    setOptimisticMessages((prev) => [...prev, tempUserMsg]);
    setIsThinking(true);
    setBrainError(null);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }
      const { res, data } = await apiFetchJson<any>(
        '/api/brain/think',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ prompt }),
        },
        4
      );
      if (!res.ok) {
        throw new Error(data?.error ?? `Request failed (HTTP ${res.status}).`);
      }
      const packet = data as BrainPacket;
      setLatestPacket(packet);
      if (packet.pendingConfirmations?.length) {
        setPendingConfirmations((prev) => [...prev, ...packet.pendingConfirmations]);
      }

      // Immediately reflect both turns while syncing SQLite state
      const tempAssistantMsg: ChatMessageRecord = {
        id: -(Date.now() + 1),
        session_id: 'default',
        role: 'assistant',
        content: packet.response,
        packet_json: JSON.stringify(packet),
        created_at: new Date().toISOString(),
      };
      setOptimisticMessages((prev) => [...prev, tempAssistantMsg]);

      await loadMemoryState();
      setOptimisticMessages([]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const tempErrMsg: ChatMessageRecord = {
        id: -(Date.now() + 2),
        session_id: 'default',
        role: 'system',
        content: `Error: ${msg}`,
        packet_json: null,
        created_at: new Date().toISOString(),
      };
      setOptimisticMessages((prev) => [...prev, tempErrMsg]);
    } finally {
      setIsThinking(false);
    }
  };

  const handleClearChat = async () => {
    await authenticatedFetch('/api/memory/clear-chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'default' }),
    });
    setOptimisticMessages([]);
    setLatestPacket(null);
    setPendingConfirmations([]);
    setBrainError(null);
    await loadMemoryState();
  };

  const handleConfirmPendingTask = (item: PendingConfirmation) => {
    if (!accessToken) {
      setBrainError('Sign in with Google first to apply Google Tasks changes.');
      return;
    }

    const isDelete = item.action === 'delete_task';
    setConfirmRequest({
      title:
        item.action === 'create_task'
          ? 'Confirm Google Task Creation'
          : item.action === 'complete_task'
            ? 'Confirm Task Completion'
            : item.action === 'delete_task'
              ? 'Confirm Task Deletion'
              : 'Confirm Task Update',
      description: item.description,
      details: [
        { label: 'Action', value: item.action },
        { label: 'List ID', value: item.listId },
        ...(item.title ? [{ label: 'Title', value: item.title }] : []),
        ...(item.taskId ? [{ label: 'Task ID', value: item.taskId }] : []),
      ],
      confirmLabel: isDelete ? 'Delete Task' : 'Apply Change',
      destructive: isDelete,
      onConfirm: async () => {
        const listId = encodeURIComponent(item.listId || '@default');
        let res: Response;
        if (item.action === 'create_task') {
          res = await authenticatedFetch(`/api/tasks/lists/${listId}/tasks`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Google-Access-Token': accessToken,
            },
            body: JSON.stringify({
              title: item.title ?? 'Executive Task',
              notes: item.notes,
              due: item.due,
              confirmed: true,
            }),
          });
        } else if (item.action === 'delete_task' && item.taskId) {
          res = await authenticatedFetch(
            `/api/tasks/lists/${listId}/tasks/${encodeURIComponent(item.taskId)}`,
            {
              method: 'DELETE',
              headers: {
                'Content-Type': 'application/json',
                'X-Google-Access-Token': accessToken,
              },
              body: JSON.stringify({ confirmed: true }),
            }
          );
        } else if (item.taskId) {
          res = await authenticatedFetch(
            `/api/tasks/lists/${listId}/tasks/${encodeURIComponent(item.taskId)}`,
            {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                'X-Google-Access-Token': accessToken,
              },
              body: JSON.stringify({
                title: item.title,
                notes: item.notes,
                due: item.due,
                status: item.action === 'complete_task' ? 'completed' : item.status,
                confirmed: true,
              }),
            }
          );
        } else {
          throw new Error('Missing taskId for task update or deletion.');
        }

        if (!res.ok && res.status !== 204) {
          const data = await parseApiJson<any>(res).catch(() => ({}));
          throw new Error(data?.error?.message ?? data?.error ?? 'Google Tasks mutation failed.');
        }

        setPendingConfirmations((prev) => prev.filter((p) => p.id !== item.id));
        setTasksRefreshSignal((n) => n + 1);
      },
    });
  };

  const handleRunStrategy = async (symbols: string[], timeframe: string, lotSize: number) => {
    setStrategyLoading(true);
    setStrategyError(null);
    try {
      const { res, data } = await apiFetchJson<any>(
        '/api/strategy/run',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ symbols, timeframe, lotSize, recordPaperRuns: true }),
        },
        4
      );
      if (!res.ok) {
        throw new Error(data?.error ?? 'Strategy run failed.');
      }
      setEvaluations(data.evaluations ?? []);
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        setStrategyError(data.errors.map((e: any) => `${e.symbol}: ${e.error}`).join(' · '));
      }
      await loadMemoryState();
    } catch (err) {
      setStrategyError(err instanceof Error ? err.message : String(err));
    } finally {
      setStrategyLoading(false);
    }
  };

  const handleRemember = async (namespace: string, key: string, value: string) => {
    await authenticatedFetch('/api/memory/remember', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ namespace, key, value }),
    });
    await loadMemoryState();
  };

  const handleForget = async (namespace: string, key: string) => {
    await authenticatedFetch(`/api/memory/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`, {
      method: 'DELETE',
    });
    await loadMemoryState();
  };

  const handleForgetIntegration = async (appName: string) => {
    await authenticatedFetch(`/api/integrations/${encodeURIComponent(appName)}`, { method: 'DELETE' });
    if (appName === 'google_tasks') {
      await handleLogout();
    } else {
      await loadMemoryState();
    }
  };

  const handleConfirmExecute = async () => {
    if (!confirmRequest) return;
    setConfirmBusy(true);
    try {
      await confirmRequest.onConfirm();
      setConfirmRequest(null);
    } catch (err) {
      setBrainError(err instanceof Error ? err.message : String(err));
      setConfirmRequest(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  const displayedChatHistory = [...(memoryState?.chatHistory ?? []), ...optimisticMessages];

  return (
    <div className="min-h-screen bg-[#0b1118] text-slate-100">
      {/* Three-Zone Top Bar Contract */}
      <header className="border-b border-slate-800 bg-[#0d1520]">
        <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-8 px-6 py-3.5">
          <button
            type="button"
            onClick={() => setActiveTab('console')}
            className="text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
          >
            Aether
          </button>

          <nav className="flex items-center gap-6 overflow-x-auto text-sm font-medium">
            {(
              [
                ['console', 'Console'],
                ['strategy', 'Market Strategy'],
                ['tasks', 'Google Tasks'],
                ['memory', 'Memory & Logs'],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                onClick={() => setActiveTab(tabId)}
                className={`border-b-2 pb-1 transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tabId
                    ? 'border-sky-400 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {needsAuth || !accessToken ? (
              <GoogleSignInButton onClick={handleGoogleLogin} disabled={isLoggingIn} />
            ) : (
              <div className="flex items-center gap-3">
                <span className="hidden text-xs text-slate-300 sm:inline">
                  {user?.email ?? 'Google Connected'}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1360px] px-6 py-6">
        {authError && (
          <div className="mb-5 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-300">
            {authError}
          </div>
        )}

        {activeTab === 'console' && (
          <ConsoleView
            chatHistory={displayedChatHistory}
            latestPacket={latestPacket}
            toolLogs={memoryState?.toolLogs ?? []}
            integrations={memoryState?.integrations ?? []}
            googleSignedIn={!needsAuth && Boolean(accessToken)}
            isThinking={isThinking}
            errorMessage={brainError}
            onSendPrompt={handleSendPrompt}
            onClearChat={handleClearChat}
            onConfirmPendingTask={handleConfirmPendingTask}
            onDismissPendingTask={(id) =>
              setPendingConfirmations((prev) => prev.filter((p) => p.id !== id))
            }
            onForgetIntegration={handleForgetIntegration}
            pendingConfirmations={pendingConfirmations}
          />
        )}

        {activeTab === 'strategy' && (
          <MarketStrategyView
            evaluations={evaluations}
            history={memoryState?.strategyRuns ?? []}
            loading={strategyLoading}
            error={strategyError}
            onRunStrategy={handleRunStrategy}
          />
        )}

        {activeTab === 'tasks' && (
          <GoogleTasksView
            accessToken={accessToken}
            needsAuth={needsAuth}
            isLoggingIn={isLoggingIn}
            onGoogleLogin={handleGoogleLogin}
            onRequestConfirm={(req) => setConfirmRequest(req)}
            refreshSignal={tasksRefreshSignal}
          />
        )}

        {activeTab === 'memory' && (
          <MemoryLogsView
            memoryState={memoryState}
            onRemember={handleRemember}
            onForget={handleForget}
          />
        )}
      </main>

      <ConfirmActionModal
        request={confirmRequest}
        busy={confirmBusy}
        onCancel={() => {
          if (!confirmBusy) setConfirmRequest(null);
        }}
      />
    </div>
  );
}
