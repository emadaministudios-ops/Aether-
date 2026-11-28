import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FunctionDeclaration, Type } from '@google/genai';
import { AetherMemory } from './memory.js';
import {
  DEFAULT_WATCHLIST,
  getLiveMarketQuote,
  evaluateCandlestickStrategy,
  runStrategyCycle,
} from './market.js';
import { listGoogleTaskLists, listGoogleTasks } from './tasks.js';

export interface ToolExecutionContext {
  memory: AetherMemory;
  googleAccessToken?: string | null;
}

export interface PendingConfirmation {
  id: string;
  action: 'create_task' | 'update_task' | 'complete_task' | 'delete_task';
  listId: string;
  taskId?: string;
  title?: string;
  notes?: string;
  due?: string;
  status?: 'needsAction' | 'completed';
  description: string;
}

export interface ToolRunRecord {
  toolName: string;
  args: Record<string, unknown>;
  status: 'success' | 'error' | 'pending_confirmation';
  summary: string;
  latencyMs: number;
  pendingConfirmation?: PendingConfirmation;
}

export const WORKSPACE_ROOT = path.resolve(process.env.AETHER_WORKSPACE_DIR?.trim() || path.resolve(process.cwd(), 'workspace_sandbox'));

function resolveSafeWorkspacePath(relativePath: string): string {
  fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
  const rootInfo = fs.lstatSync(WORKSPACE_ROOT);
  if (rootInfo.isSymbolicLink()) {
    throw new Error('Access denied: the Aether workspace root cannot be a symbolic link.');
  }

  const root = fs.realpathSync(WORKSPACE_ROOT);
  const cleaned = String(relativePath ?? '').replace(/^[/\\\\]+/, '');
  if (!cleaned || cleaned === '.') {
    return root;
  }

  const resolved = path.resolve(root, cleaned);
  const relative = path.relative(root, resolved);
  if (!relative || relative === '.' || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)) {
    if (resolved === root) return root;
    throw new Error('Access denied: path escapes the Aether workspace sandbox.');
  }

  // Reject symlinks in every existing path component. Otherwise a seemingly
  // contained path could follow a symlink outside the workspace.
  let current = root;
  for (const segment of relative.split(path.sep)) {
    current = path.join(current, segment);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) {
        throw new Error('Access denied: symbolic links are not allowed in the Aether workspace.');
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Access denied:')) throw error;
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return resolved;
}

export class ToolManager {
  private memory: AetherMemory;

  constructor(memory: AetherMemory) {
    this.memory = memory;
    fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
  }

  getFunctionDeclarations(): FunctionDeclaration[] {
    return [
      {
        name: 'market_quote',
        description:
          'Fetch live market quote and recent OHLC candlesticks for crypto (BTCUSDm, ETHUSDm) or equities (PLTRm, NVDAm, AAPL, etc.).',
        parameters: {
          type: Type.OBJECT,
          properties: {
            symbol: {
              type: Type.STRING,
              description: 'Ticker or MT5 symbol such as BTCUSDm, PLTRm, NVDAm, BTC, NVDA.',
            },
            timeframe: {
              type: Type.STRING,
              description: 'Candle timeframe: M5, M15, H1, or D1. Defaults to M5.',
            },
          },
          required: ['symbol'],
        },
      },
      {
        name: 'strategy_analyzer',
        description:
          'Run the Exness MT5 multi-indicator candlestick strategy (EMA 9/21, RSI 14, MACD, ATR-based SL/TP) across one or more symbols.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            symbols: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Symbols to analyze. Defaults to ["BTCUSDm", "PLTRm", "NVDAm"].',
            },
            timeframe: {
              type: Type.STRING,
              description: 'Timeframe: M5, M15, H1, or D1.',
            },
            recordPaperRun: {
              type: Type.BOOLEAN,
              description: 'Whether to persist the evaluation and MT5 order payload to the SQLite ledger.',
            },
          },
        },
      },
      {
        name: 'memory_store',
        description:
          'Read or write Aether three-tier memory: long-term user preferences/rules (remember/recall/list) or working memory notes (add_note/search_notes).',
        parameters: {
          type: Type.OBJECT,
          properties: {
            operation: {
              type: Type.STRING,
              description: 'One of: remember, recall, list, add_note, search_notes',
            },
            namespace: {
              type: Type.STRING,
              description: 'Namespace for long-term memory, e.g. user_prefs, trading_config, executive_rules.',
            },
            key: {
              type: Type.STRING,
              description: 'Key name for remember/recall.',
            },
            value: {
              type: Type.STRING,
              description: 'Value to store or search query.',
            },
            title: {
              type: Type.STRING,
              description: 'Title for working memory note.',
            },
          },
          required: ['operation'],
        },
      },
      {
        name: 'file_workspace',
        description:
          'Safely list, read, write, or delete files inside Aether workspace_sandbox directory (reports, strategy exports, notes).',
        parameters: {
          type: Type.OBJECT,
          properties: {
            action: {
              type: Type.STRING,
              description: 'One of: list, read, write, delete',
            },
            path: {
              type: Type.STRING,
              description: 'Relative file path inside workspace_sandbox (e.g. "briefing.md").',
            },
            content: {
              type: Type.STRING,
              description: 'Content to write when action is "write".',
            },
          },
          required: ['action'],
        },
      },
      {
        name: 'system_diagnostics',
        description:
          'Inspect Aether system health, database memory counts, runtime uptime, and workspace files.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            detail: {
              type: Type.STRING,
              description: 'Optional focus area: memory, runtime, or all.',
            },
          },
        },
      },
      {
        name: 'google_tasks',
        description:
          'Interact with the signed-in user Google Tasks account. Reads lists/tasks immediately. Creating, completing, updating, or deleting tasks stages a confirmation request for the user to approve.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            action: {
              type: Type.STRING,
              description:
                'One of: list_lists, list_tasks, create_task, complete_task, update_task, delete_task',
            },
            listId: {
              type: Type.STRING,
              description: 'Google TaskList ID (defaults to "@default").',
            },
            taskId: {
              type: Type.STRING,
              description: 'Task ID for complete_task, update_task, or delete_task.',
            },
            title: {
              type: Type.STRING,
              description: 'Task title for create_task or update_task.',
            },
            notes: {
              type: Type.STRING,
              description: 'Task notes/description.',
            },
            due: {
              type: Type.STRING,
              description: 'RFC 3339 due date string, e.g. 2026-11-28T00:00:00.000Z.',
            },
          },
          required: ['action'],
        },
      },
    ];
  }

  listWorkspaceFiles(): Array<{ name: string; size: number; updatedAt: string }> {
    fs.mkdirSync(WORKSPACE_ROOT, { recursive: true });
    const entries = fs.readdirSync(WORKSPACE_ROOT, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile())
      .map((e) => {
        const stat = fs.statSync(path.join(WORKSPACE_ROOT, e.name));
        return {
          name: e.name,
          size: stat.size,
          updatedAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async execute(
    toolName: string,
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ): Promise<{ output: Record<string, unknown>; audit: ToolRunRecord }> {
    const start = performance.now();
    try {
      let output: Record<string, unknown>;
      let pendingConfirmation: PendingConfirmation | undefined;
      let status: 'success' | 'error' | 'pending_confirmation' = 'success';
      let summary = '';

      switch (toolName) {
        case 'market_quote': {
          const symbol = String(args.symbol ?? 'BTCUSDm');
          const timeframe = String(args.timeframe ?? 'M5');
          const quote = await getLiveMarketQuote(symbol, timeframe);
          const recentCandles = quote.candles.slice(-6);
          output = {
            symbol: quote.symbol,
            displaySymbol: quote.displaySymbol,
            price: quote.price,
            change24hPct: quote.change24hPct,
            high24h: quote.high24h,
            low24h: quote.low24h,
            source: quote.source,
            updatedAt: quote.updatedAt,
            recentCandleCount: recentCandles.length,
            latestCandle: recentCandles.at(-1) ?? null,
          };
          summary = `Fetched live ${quote.symbol} price ($${quote.price}) from ${quote.source}.`;
          break;
        }

        case 'strategy_analyzer': {
          const symbols = Array.isArray(args.symbols) && args.symbols.length
            ? args.symbols.map((s) => String(s))
            : [...DEFAULT_WATCHLIST];
          const timeframe = String(args.timeframe ?? 'M5');
          const recordPaperRun = args.recordPaperRun !== false;
          const result = await runStrategyCycle(ctx.memory, symbols, timeframe, 0.01, recordPaperRun);
          output = result;
          const sigSummary = result.evaluations
            .map((e) => `${e.symbol}:${e.signal}@${e.price}`)
            .join(', ');
          summary = sigSummary
            ? `Analyzed ${result.evaluations.length} symbols (${sigSummary}).`
            : `Strategy analyzer completed with ${result.errors.length} feed errors.`;
          break;
        }

        case 'memory_store': {
          const op = String(args.operation ?? 'list');
          const ns = String(args.namespace ?? 'user_prefs');
          const key = String(args.key ?? '');
          const value = String(args.value ?? '');

          if (op === 'remember') {
            if (!key.trim() || !value.trim()) {
              throw new Error('Both key and value are required for remember.');
            }
            const entry = ctx.memory.remember(ns, key, value);
            output = { stored: entry };
            summary = `Stored long-term memory [${ns}/${key}].`;
          } else if (op === 'recall') {
            const val = ctx.memory.recall(ns, key);
            output = { namespace: ns, key, value: val };
            summary = val ? `Recalled [${ns}/${key}].` : `No entry found for [${ns}/${key}].`;
          } else if (op === 'add_note') {
            const title = String(args.title ?? (key || 'Executive Note'));
            const item = ctx.memory.addWorkingMemory('agent', title, value || title, [ns]);
            output = { workingMemory: item };
            summary = `Added working memory note "${title}".`;
          } else if (op === 'search_notes') {
            const matches = ctx.memory.searchWorkingMemory(value || key, 5);
            output = { matches };
            summary = `Searched working memory (${matches.length} matches).`;
          } else {
            const entries = ctx.memory.listLongTerm(args.namespace ? ns : undefined);
            output = { entries };
            summary = `Listed ${entries.length} long-term memory records.`;
          }
          break;
        }

        case 'file_workspace': {
          const action = String(args.action ?? 'list');
          const relPath = String(args.path ?? '');
          if (action === 'list') {
            const files = this.listWorkspaceFiles();
            output = { workspaceRoot: 'workspace_sandbox', files };
            summary = `Listed ${files.length} workspace file(s).`;
          } else if (action === 'read') {
            const target = resolveSafeWorkspacePath(relPath);
            if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
              throw new Error(`File not found: ${relPath}`);
            }
            const content = fs.readFileSync(target, 'utf8');
            output = { path: relPath, content };
            summary = `Read ${relPath} (${content.length} chars).`;
          } else if (action === 'write') {
            const target = resolveSafeWorkspacePath(relPath);
            if (target === WORKSPACE_ROOT) {
              throw new Error('Specify a file name to write.');
            }
            fs.mkdirSync(path.dirname(target), { recursive: true });
            const content = String(args.content ?? '');
            fs.writeFileSync(target, content, 'utf8');
            output = { path: relPath, bytesWritten: Buffer.byteLength(content, 'utf8') };
            summary = `Wrote ${relPath} to workspace_sandbox.`;
          } else if (action === 'delete') {
            const target = resolveSafeWorkspacePath(relPath);
            if (target === WORKSPACE_ROOT || !fs.existsSync(target)) {
              throw new Error(`Cannot delete: ${relPath}`);
            }
            fs.rmSync(target, { recursive: true, force: false });
            output = { deleted: relPath };
            summary = `Deleted ${relPath} from workspace_sandbox.`;
          } else {
            throw new Error(`Unknown file_workspace action: ${action}`);
          }
          break;
        }

        case 'system_diagnostics': {
          const stats = ctx.memory.getStats();
          const mem = process.memoryUsage();
          output = {
            nodeVersion: process.version,
            platform: `${os.platform()} ${os.arch()}`,
            uptimeSeconds: Math.round(process.uptime()),
            heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
            memoryStats: stats,
            workspaceFiles: this.listWorkspaceFiles(),
            geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
            googleTasksAuthenticated: Boolean(ctx.googleAccessToken),
          };
          summary = `Diagnostics ok (uptime ${output.uptimeSeconds}s, ${stats.longTermCount} memory rules).`;
          break;
        }

        case 'google_tasks': {
          const action = String(args.action ?? 'list_tasks');
          const listId = String(args.listId ?? '@default');

          if (!ctx.googleAccessToken) {
            output = {
              authenticated: false,
              error: 'Google Tasks requires the user to Sign in with Google first.',
            };
            status = 'error';
            summary = 'Google Tasks unavailable until user signs in with Google.';
            break;
          }

          if (action === 'list_lists') {
            const res = await listGoogleTaskLists(ctx.googleAccessToken);
            if (res.status >= 400) {
              throw new Error(res.data?.error?.message ?? `Google Tasks returned ${res.status}`);
            }
            output = { taskLists: res.data?.items ?? [] };
            summary = `Loaded ${(res.data?.items ?? []).length} Google Task list(s).`;
          } else if (action === 'list_tasks') {
            const res = await listGoogleTasks(ctx.googleAccessToken, listId, true);
            if (res.status >= 400) {
              throw new Error(res.data?.error?.message ?? `Google Tasks returned ${res.status}`);
            }
            const items = res.data?.items ?? [];
            output = { listId, tasks: items };
            summary = `Loaded ${items.length} task(s) from list ${listId}.`;
          } else if (
            action === 'create_task' ||
            action === 'complete_task' ||
            action === 'update_task' ||
            action === 'delete_task'
          ) {
            const title = args.title ? String(args.title) : undefined;
            const taskId = args.taskId ? String(args.taskId) : undefined;
            const notes = args.notes ? String(args.notes) : undefined;
            const due = args.due ? String(args.due) : undefined;

            const descMap: Record<string, string> = {
              create_task: `Create Google Task "${title ?? 'Untitled'}" in list ${listId}`,
              complete_task: `Mark Google Task ${taskId ?? '(unknown)'} as completed`,
              update_task: `Update Google Task ${taskId ?? '(unknown)'}${title ? ` ("${title}")` : ''}`,
              delete_task: `Permanently delete Google Task ${taskId ?? '(unknown)'}`,
            };

            pendingConfirmation = {
              id: `confirm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              action,
              listId,
              taskId,
              title,
              notes,
              due,
              status: action === 'complete_task' ? 'completed' : undefined,
              description: descMap[action],
            };
            status = 'pending_confirmation';
            output = {
              requiresConfirmation: true,
              pendingConfirmation,
              message:
                'Mutating Google Tasks requires explicit user confirmation. Present this pending action to the user so they can confirm or cancel in the dialog.',
            };
            summary = `Awaiting user confirmation: ${descMap[action]}`;
          } else {
            throw new Error(`Unsupported google_tasks action: ${action}`);
          }
          break;
        }

        default:
          throw new Error(`Unknown tool: ${toolName}`);
      }

      const latencyMs = Math.round(performance.now() - start);
      ctx.memory.logToolExecution(toolName, args, summary, status, latencyMs);
      return {
        output,
        audit: {
          toolName,
          args,
          status,
          summary,
          latencyMs,
          pendingConfirmation,
        },
      };
    } catch (err) {
      const latencyMs = Math.round(performance.now() - start);
      const errMsg = err instanceof Error ? err.message : String(err);
      ctx.memory.logToolExecution(toolName, args, errMsg, 'error', latencyMs);
      return {
        output: { error: errMsg },
        audit: {
          toolName,
          args,
          status: 'error',
          summary: errMsg,
          latencyMs,
        },
      };
    }
  }
}
