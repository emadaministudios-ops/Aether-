import { useState, useEffect, useRef, FormEvent } from 'react';
import { Send, Trash2, CheckSquare, Wrench, Activity, ShieldAlert } from 'lucide-react';
import {
  BrainPacket,
  ChatMessageRecord,
  IntegrationRecord,
  PendingConfirmation,
  ToolAuditEntry,
} from '../types/aether';

interface ConsoleViewProps {
  chatHistory: ChatMessageRecord[];
  latestPacket: BrainPacket | null;
  toolLogs: ToolAuditEntry[];
  integrations: IntegrationRecord[];
  googleSignedIn: boolean;
  isThinking: boolean;
  errorMessage: string | null;
  onSendPrompt: (prompt: string) => Promise<void>;
  onClearChat: () => Promise<void>;
  onConfirmPendingTask: (item: PendingConfirmation) => void;
  onDismissPendingTask: (id: string) => void;
  onForgetIntegration: (appName: string) => Promise<void>;
  pendingConfirmations: PendingConfirmation[];
}

const STARTER_PROMPTS = [
  'Analyze BTCUSDm, PLTRm, and NVDAm strategy signals now',
  'List my Google Tasks and prioritize what needs action today',
  'Run system diagnostics and summarize memory stats',
];

export function ConsoleView({
  chatHistory,
  latestPacket,
  toolLogs,
  integrations,
  googleSignedIn,
  isThinking,
  errorMessage,
  onSendPrompt,
  onClearChat,
  onConfirmPendingTask,
  onDismissPendingTask,
  onForgetIntegration,
  pendingConfirmations,
}: ConsoleViewProps) {
  const [input, setInput] = useState('');
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatHistory.length, isThinking]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isThinking) return;
    const text = input.trim();
    setInput('');
    await onSendPrompt(text);
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Primary Conversation & Reasoning Stream */}
      <section className="flex h-[680px] flex-col rounded-xl border border-slate-800 bg-[#111a24] lg:col-span-8">
        <div className="flex items-center justify-between gap-4 border-b border-slate-800 px-6 py-4">
          <div>
            <h1 className="text-lg font-semibold text-slate-100">Executive Console</h1>
            <p className="mt-0.5 text-xs text-slate-400">
              Conversation thread · Gemini 4 Hydrogen · Live market &amp; Google Tasks tools
            </p>
          </div>
          <button
            type="button"
            onClick={onClearChat}
            disabled={isThinking || chatHistory.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear Session
          </button>
        </div>

        {/* Scrollable User <-> Model Conversation Display */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {chatHistory.length === 0 && !isThinking ? (
            <div className="flex h-full flex-col items-start justify-center py-8">
              <h2 className="text-base font-semibold text-slate-100">
                Ready for executive directives
              </h2>
              <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-slate-400">
                Send a message below to start a conversation with Aether. Your messages and
                Aether&apos;s tool-backed responses will appear here in a persistent thread.
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                {STARTER_PROMPTS.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => onSendPrompt(sample)}
                    disabled={isThinking}
                    className="rounded-lg border border-slate-700 bg-[#0b1118] px-3.5 py-2 text-left text-xs font-medium text-slate-200 transition-colors hover:border-sky-500/60 hover:text-white"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            chatHistory.map((msg) => {
              let parsedPacket: BrainPacket | null = null;
              if (msg.role === 'assistant' && msg.packet_json) {
                try {
                  parsedPacket = JSON.parse(msg.packet_json) as BrainPacket;
                } catch {
                  parsedPacket = null;
                }
              }

              const isUser = msg.role === 'user';
              const isSystem = msg.role === 'system';

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-xl border px-4 py-3 ${
                      isUser
                        ? 'border-sky-500/30 bg-sky-950/40 text-slate-100'
                        : isSystem
                          ? 'border-red-500/40 bg-red-500/10 text-red-200'
                          : 'border-slate-800 bg-[#0b1118] text-slate-200'
                    }`}
                  >
                    <div className="mb-1.5 flex items-center gap-2 text-xs text-slate-400">
                      <span
                        className={`font-semibold ${
                          isUser
                            ? 'text-sky-300'
                            : isSystem
                              ? 'text-red-300'
                              : 'text-emerald-400'
                        }`}
                      >
                        {isUser ? 'You' : isSystem ? 'System' : 'Aether'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {new Date(msg.created_at).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                      {parsedPacket && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-slate-500">
                            {parsedPacket.latencyMs} ms
                          </span>
                        </>
                      )}
                    </div>

                    <div className="whitespace-pre-wrap text-sm leading-relaxed">
                      {msg.content}
                    </div>

                    {parsedPacket && parsedPacket.toolRuns.length > 0 && (
                      <div className="mt-2.5 border-t border-slate-800 pt-2 text-xs text-slate-400">
                        Tools executed:{' '}
                        <span className="font-mono text-slate-300">
                          {parsedPacket.toolRuns.map((t) => t.toolName).join(' · ')}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {isThinking && (
            <div className="flex items-start">
              <div className="max-w-[80%] rounded-xl border border-slate-800 bg-[#0b1118] px-4 py-3 text-xs text-amber-300">
                Aether is reasoning and executing tools...
              </div>
            </div>
          )}

          {errorMessage && (
            <div className="flex items-start gap-2.5 rounded-lg border border-red-500/40 bg-red-500/10 p-3.5 text-xs text-red-300">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <div>
                <p className="font-semibold text-red-200">Request failed</p>
                <p className="mt-0.5">{errorMessage}</p>
              </div>
            </div>
          )}

          {pendingConfirmations.length > 0 && (
            <div className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                <CheckSquare className="h-4 w-4" />
                Pending Google Tasks Confirmations
              </div>
              {pendingConfirmations.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 border-t border-amber-500/20 pt-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-100">{item.description}</p>
                    <p className="mt-0.5 font-mono text-xs text-slate-400">
                      Action: {item.action} · List: {item.listId}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onDismissPendingTask(item.id)}
                      className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 whitespace-nowrap"
                    >
                      Dismiss
                    </button>
                    <button
                      type="button"
                      onClick={() => onConfirmPendingTask(item)}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 whitespace-nowrap"
                    >
                      Review &amp; Confirm
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div ref={threadEndRef} />
        </div>

        <form onSubmit={handleSubmit} className="border-t border-slate-800 p-4">
          <div className="flex items-center gap-3">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={isThinking}
              placeholder="Message Aether (e.g. Analyze BTC, check my Google Tasks, or store a rule)..."
              className="flex-1 rounded-lg border border-slate-700 bg-[#0b1118] px-4 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={isThinking || !input.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-sky-500 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Send className="h-4 w-4" />
              Send
            </button>
          </div>
        </form>
      </section>

      {/* Right Context & Tool Execution Inspector */}
      <aside className="flex flex-col gap-6 lg:col-span-4">
        <div className="rounded-xl border border-slate-800 bg-[#111a24] p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
            <Activity className="h-4 w-4 text-sky-400" />
            Reasoning &amp; Market Context
          </div>
          {latestPacket ? (
            <div className="mt-4 space-y-4 text-xs">
              <div>
                <p className="text-slate-400">Synthesis</p>
                <p className="mt-1 leading-relaxed text-slate-200">{latestPacket.reasoning}</p>
              </div>
              <div className="border-t border-slate-800 pt-3">
                <p className="text-slate-400">Market Snapshot</p>
                <p className="mt-1 font-mono leading-relaxed text-slate-200">
                  {latestPacket.marketAnalysis}
                </p>
              </div>
              <div className="border-t border-slate-800 pt-3">
                <p className="text-slate-400">Scenario Envelope</p>
                <p className="mt-1 leading-relaxed text-slate-200">{latestPacket.prediction}</p>
              </div>
              <div className="flex items-center justify-between border-t border-slate-800 pt-3 font-mono text-slate-400 tabular-nums">
                <span>Model: {latestPacket.modelId}</span>
                <span>{latestPacket.latencyMs} ms</span>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-xs leading-relaxed text-slate-400">
              Send a prompt to inspect the structured reasoning summary, live market context, and tool latency.
            </p>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111a24] p-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
            <Wrench className="h-4 w-4 text-emerald-400" />
            Recent Tool Executions
          </div>
          {toolLogs.length === 0 ? (
            <p className="mt-3 text-xs text-slate-400">No tool calls logged yet in this database.</p>
          ) : (
            <div className="mt-3 max-h-56 divide-y divide-slate-800 overflow-y-auto">
              {toolLogs.slice(0, 8).map((log) => (
                <div key={log.id} className="py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-medium text-slate-200">{log.tool_name}</span>
                    <span
                      className={`font-mono tabular-nums ${
                        log.status === 'error'
                          ? 'text-red-400'
                          : log.status === 'pending_confirmation'
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                      }`}
                    >
                      {log.status} · {log.latency_ms} ms
                    </span>
                  </div>
                  <p className="mt-1 truncate text-slate-400">{log.result_summary}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111a24] p-5">
          <h2 className="text-xs font-semibold text-slate-300">Connected Capabilities</h2>
          <div className="mt-3 divide-y divide-slate-800 text-xs">
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-300">Google Tasks</span>
              <span className={googleSignedIn ? 'text-emerald-400' : 'text-slate-400'}>
                {googleSignedIn ? 'Connected' : 'Sign-in required'}
              </span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-300">Exness MT5 Strategy Engine</span>
              <span className="text-emerald-400">Active</span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-300">SQLite Three-Tier Memory</span>
              <span className="text-emerald-400">Active</span>
            </div>
            {integrations.map((item) => (
              <div key={item.app_name} className="flex items-center justify-between gap-2 py-2">
                <span className="capitalize text-slate-300">{item.app_name}</span>
                <div className="flex items-center gap-3">
                  <span className="text-slate-400">{item.status}</span>
                  <button
                    type="button"
                    onClick={() => onForgetIntegration(item.app_name)}
                    className="text-xs text-red-400 hover:text-red-300"
                  >
                    Forget
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}
