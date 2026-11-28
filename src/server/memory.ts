import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface ChatMessageRecord {
  id: number;
  session_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  packet_json: string | null;
  created_at: string;
}

export interface LongTermEntry {
  id: number;
  namespace: string;
  key: string;
  value: string;
  updated_at: string;
}

export interface WorkingMemoryItem {
  id: number;
  task_id: string;
  title: string;
  content: string;
  tags: string;
  score?: number;
  created_at: string;
}

export interface ToolAuditEntry {
  id: number;
  tool_name: string;
  args_json: string;
  result_summary: string;
  status: 'success' | 'error' | 'pending_confirmation';
  latency_ms: number;
  created_at: string;
}

export interface IntegrationRecord {
  app_name: string;
  status: string;
  metadata_json: string;
  updated_at: string;
}

export interface StrategyRunRecord {
  id: number;
  symbol: string;
  timeframe: string;
  signal: 'BUY' | 'SELL' | 'HOLD';
  price: number;
  sl: number | null;
  tp: number | null;
  confidence: number;
  indicators_json: string;
  paper_order_json: string | null;
  created_at: string;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

function termFrequency(tokens: string[]): Map<string, number> {
  const tf = new Map<string, number>();
  for (const t of tokens) {
    tf.set(t, (tf.get(t) ?? 0) + 1);
  }
  return tf;
}

function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [k, va] of a.entries()) {
    normA += va * va;
    const vb = b.get(k);
    if (vb) dot += va * vb;
  }
  for (const vb of b.values()) {
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export class AetherMemory {
  private db: DatabaseSync;
  private shortTermBuffer: Array<{ role: string; content: string; timestamp: string }> = [];
  private readonly maxShortTerm = 20;

  constructor(storageDir = path.resolve(process.cwd(), 'data')) {
    fs.mkdirSync(storageDir, { recursive: true });
    const dbPath = path.join(storageDir, 'aether.db');
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
    this.seedShortTermFromDb();
  }

  private initSchema() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;

      CREATE TABLE IF NOT EXISTS chat_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL DEFAULT 'default',
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        packet_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS long_term_memory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        namespace TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(namespace, key)
      );

      CREATE TABLE IF NOT EXISTS working_memory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        tags TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS integrations (
        app_name TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tool_audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tool_name TEXT NOT NULL,
        args_json TEXT NOT NULL,
        result_summary TEXT NOT NULL,
        status TEXT NOT NULL,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS strategy_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        signal TEXT NOT NULL,
        price REAL NOT NULL,
        sl REAL,
        tp REAL,
        confidence INTEGER NOT NULL,
        indicators_json TEXT NOT NULL,
        paper_order_json TEXT,
        created_at TEXT NOT NULL
      );
    `);

    const existingEngine = this.recall('system_rules', 'architecture');
    if (!existingEngine) {
      this.remember(
        'system_rules',
        'architecture',
        'Aether operates on a Think-Act-Observe loop backed by three-tier memory, live market feeds, and Google Tasks.'
      );
    }
    const existingTrading = this.recall('trading_config', 'default_symbols');
    if (!existingTrading) {
      this.remember('trading_config', 'default_symbols', 'BTCUSDm, PLTRm, NVDAm');
    }
  }

  private seedShortTermFromDb() {
    const recent = this.getChatHistory(this.maxShortTerm);
    this.shortTermBuffer = recent.map((m) => ({
      role: m.role,
      content: m.content,
      timestamp: m.created_at,
    }));
  }

  // Tier 1 + Persistent Chat: Short-term session context & history
  saveChat(
    role: 'user' | 'assistant' | 'system',
    content: string,
    packet?: Record<string, unknown> | null,
    sessionId = 'default'
  ): ChatMessageRecord {
    const now = new Date().toISOString();
    const packetJson = packet ? JSON.stringify(packet) : null;
    const stmt = this.db.prepare(
      `INSERT INTO chat_history (session_id, role, content, packet_json, created_at)
       VALUES (?, ?, ?, ?, ?)`
    );
    const result = stmt.run(sessionId, role, content, packetJson, now);

    this.shortTermBuffer.push({ role, content, timestamp: now });
    if (this.shortTermBuffer.length > this.maxShortTerm) {
      this.shortTermBuffer = this.shortTermBuffer.slice(-this.maxShortTerm);
    }

    return {
      id: Number(result.lastInsertRowid),
      session_id: sessionId,
      role,
      content,
      packet_json: packetJson,
      created_at: now,
    };
  }

  getChatHistory(limit = 50, sessionId = 'default'): ChatMessageRecord[] {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const stmt = this.db.prepare(
      `SELECT id, session_id, role, content, packet_json, created_at
       FROM chat_history
       WHERE session_id = ?
       ORDER BY id DESC
       LIMIT ?`
    );
    const rows = stmt.all(sessionId, safeLimit) as unknown as ChatMessageRecord[];
    return rows.reverse();
  }

  getShortTermContext(): Array<{ role: string; content: string; timestamp: string }> {
    return [...this.shortTermBuffer];
  }

  clearChat(sessionId = 'default'): void {
    const stmt = this.db.prepare(`DELETE FROM chat_history WHERE session_id = ?`);
    stmt.run(sessionId);
    this.shortTermBuffer = [];
  }

  // Tier 2: Working Memory (Task-specific semantic retrieval)
  addWorkingMemory(taskId: string, title: string, content: string, tags: string[] = []): WorkingMemoryItem {
    const now = new Date().toISOString();
    const tagStr = tags.join(',');
    const stmt = this.db.prepare(
      `INSERT INTO working_memory (task_id, title, content, tags, created_at)
       VALUES (?, ?, ?, ?, ?)`
    );
    const result = stmt.run(taskId, title, content, tagStr, now);
    return {
      id: Number(result.lastInsertRowid),
      task_id: taskId,
      title,
      content,
      tags: tagStr,
      created_at: now,
    };
  }

  searchWorkingMemory(query: string, limit = 5): WorkingMemoryItem[] {
    const stmt = this.db.prepare(
      `SELECT id, task_id, title, content, tags, created_at
       FROM working_memory
       ORDER BY id DESC
       LIMIT 100`
    );
    const items = stmt.all() as unknown as WorkingMemoryItem[];
    if (!query.trim()) {
      return items.slice(0, limit);
    }

    const qTokens = termFrequency(tokenize(query));
    const scored = items.map((item) => {
      const docTokens = termFrequency(tokenize(`${item.title} ${item.content} ${item.tags}`));
      const score = cosineSimilarity(qTokens, docTokens);
      return { ...item, score: Number(score.toFixed(4)) };
    });

    scored.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    return scored.slice(0, limit);
  }

  // Tier 3: Long-Term Knowledge & User Preferences (SQLite)
  remember(namespace: string, key: string, value: string): LongTermEntry {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      `INSERT INTO long_term_memory (namespace, key, value, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(namespace, key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`
    );
    stmt.run(namespace.trim(), key.trim(), value, now);
    const row = this.db
      .prepare(`SELECT id, namespace, key, value, updated_at FROM long_term_memory WHERE namespace = ? AND key = ?`)
      .get(namespace.trim(), key.trim()) as unknown as LongTermEntry;
    return row;
  }

  recall(namespace: string, key: string): string | null {
    const row = this.db
      .prepare(`SELECT value FROM long_term_memory WHERE namespace = ? AND key = ?`)
      .get(namespace.trim(), key.trim()) as { value?: string } | undefined;
    return row?.value ?? null;
  }

  listLongTerm(namespace?: string): LongTermEntry[] {
    if (namespace) {
      return this.db
        .prepare(
          `SELECT id, namespace, key, value, updated_at
           FROM long_term_memory
           WHERE namespace = ?
           ORDER BY updated_at DESC`
        )
        .all(namespace) as unknown as LongTermEntry[];
    }
    return this.db
      .prepare(
        `SELECT id, namespace, key, value, updated_at
         FROM long_term_memory
         ORDER BY updated_at DESC`
      )
      .all() as unknown as LongTermEntry[];
  }

  forget(namespace: string, key: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM long_term_memory WHERE namespace = ? AND key = ?`)
      .run(namespace.trim(), key.trim());
    return Number(res.changes) > 0;
  }

  // Integration Hub status (metadata only — never stores OAuth access tokens on disk)
  upsertIntegration(appName: string, status: string, metadata: Record<string, unknown> = {}): IntegrationRecord {
    const now = new Date().toISOString();
    const metaJson = JSON.stringify(metadata);
    this.db
      .prepare(
        `INSERT INTO integrations (app_name, status, metadata_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(app_name) DO UPDATE SET
           status = excluded.status,
           metadata_json = excluded.metadata_json,
           updated_at = excluded.updated_at`
      )
      .run(appName.toLowerCase(), status, metaJson, now);
    return {
      app_name: appName.toLowerCase(),
      status,
      metadata_json: metaJson,
      updated_at: now,
    };
  }

  getIntegrations(): IntegrationRecord[] {
    return this.db
      .prepare(`SELECT app_name, status, metadata_json, updated_at FROM integrations ORDER BY updated_at DESC`)
      .all() as unknown as IntegrationRecord[];
  }

  removeIntegration(appName: string): boolean {
    const res = this.db.prepare(`DELETE FROM integrations WHERE app_name = ?`).run(appName.toLowerCase());
    return Number(res.changes) > 0;
  }

  // Tool Audit Stream
  logToolExecution(
    toolName: string,
    args: Record<string, unknown>,
    resultSummary: string,
    status: 'success' | 'error' | 'pending_confirmation',
    latencyMs: number
  ): ToolAuditEntry {
    const now = new Date().toISOString();
    const argsJson = JSON.stringify(args);
    const clipped = resultSummary.slice(0, 600);
    const res = this.db
      .prepare(
        `INSERT INTO tool_audit_log (tool_name, args_json, result_summary, status, latency_ms, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(toolName, argsJson, clipped, status, Math.round(latencyMs), now);
    return {
      id: Number(res.lastInsertRowid),
      tool_name: toolName,
      args_json: argsJson,
      result_summary: clipped,
      status,
      latency_ms: Math.round(latencyMs),
      created_at: now,
    };
  }

  getToolLogs(limit = 60): ToolAuditEntry[] {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    return this.db
      .prepare(
        `SELECT id, tool_name, args_json, result_summary, status, latency_ms, created_at
         FROM tool_audit_log
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(safeLimit) as unknown as ToolAuditEntry[];
  }

  // Strategy Run History
  saveStrategyRun(run: Omit<StrategyRunRecord, 'id' | 'created_at'>): StrategyRunRecord {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO strategy_runs
         (symbol, timeframe, signal, price, sl, tp, confidence, indicators_json, paper_order_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        run.symbol,
        run.timeframe,
        run.signal,
        run.price,
        run.sl,
        run.tp,
        run.confidence,
        run.indicators_json,
        run.paper_order_json,
        now
      );
    return {
      id: Number(res.lastInsertRowid),
      created_at: now,
      ...run,
    };
  }

  getStrategyRuns(limit = 30): StrategyRunRecord[] {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    return this.db
      .prepare(
        `SELECT id, symbol, timeframe, signal, price, sl, tp, confidence, indicators_json, paper_order_json, created_at
         FROM strategy_runs
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(safeLimit) as unknown as StrategyRunRecord[];
  }

  getStats() {
    const chatCount = (this.db.prepare(`SELECT COUNT(*) AS c FROM chat_history`).get() as { c: number }).c;
    const longTermCount = (this.db.prepare(`SELECT COUNT(*) AS c FROM long_term_memory`).get() as { c: number }).c;
    const workingCount = (this.db.prepare(`SELECT COUNT(*) AS c FROM working_memory`).get() as { c: number }).c;
    const toolCount = (this.db.prepare(`SELECT COUNT(*) AS c FROM tool_audit_log`).get() as { c: number }).c;
    const strategyCount = (this.db.prepare(`SELECT COUNT(*) AS c FROM strategy_runs`).get() as { c: number }).c;
    return {
      chatCount,
      longTermCount,
      workingCount,
      toolCount,
      strategyCount,
      shortTermBufferSize: this.shortTermBuffer.length,
    };
  }
}
