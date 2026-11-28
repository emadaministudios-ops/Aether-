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

export interface BrainPacket {
  reasoning: string;
  marketAnalysis: string;
  prediction: string;
  response: string;
  confidence: number;
  latencyMs: number;
  modelId: string;
  toolRuns: ToolRunRecord[];
  pendingConfirmations: PendingConfirmation[];
  liveQuotes: Array<{
    symbol: string;
    price: number;
    change24hPct: number | null;
    signal?: string;
    source: string;
    updatedAt: string;
  }>;
}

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

export interface StrategyIndicators {
  lastClose: number;
  lastOpen: number;
  candleBias: 'bullish' | 'bearish' | 'doji';
  emaFast9: number;
  emaSlow21: number;
  rsi14: number;
  macd: number;
  macdSignal: number;
  macdHistogram: number;
  atr14: number;
}

export interface StrategyEvaluation {
  symbol: string;
  timeframe: string;
  signal: 'BUY' | 'SELL' | 'HOLD';
  confidence: number;
  price: number;
  sl: number | null;
  tp: number | null;
  riskRewardRatio: number;
  lotSize: number;
  magicNumber: number;
  rationale: string[];
  indicators: StrategyIndicators;
  mt5OrderPayload: Record<string, unknown> | null;
  source: string;
  updatedAt: string;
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

export interface MemoryStatePayload {
  chatHistory: ChatMessageRecord[];
  longTermMemory: LongTermEntry[];
  workingMemory: WorkingMemoryItem[];
  toolLogs: ToolAuditEntry[];
  integrations: IntegrationRecord[];
  strategyRuns: StrategyRunRecord[];
  workspaceFiles: Array<{ name: string; size: number; updatedAt: string }>;
  stats: {
    chatCount: number;
    longTermCount: number;
    workingCount: number;
    toolCount: number;
    strategyCount: number;
    shortTermBufferSize: number;
  };
}

export interface GoogleTaskList {
  id: string;
  title: string;
  updated?: string;
}

export interface GoogleTaskItem {
  id: string;
  title: string;
  notes?: string;
  status: 'needsAction' | 'completed';
  due?: string;
  completed?: string;
  updated?: string;
}
