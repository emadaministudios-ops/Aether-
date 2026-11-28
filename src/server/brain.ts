import { Content, GoogleGenAI, Part } from '@google/genai';
import { AetherMemory } from './memory.js';
import { DEFAULT_WATCHLIST, evaluateCandlestickStrategy, getLiveMarketQuote } from './market.js';
import { PendingConfirmation, ToolManager, ToolRunRecord } from './tools.js';

export const AETHER_MODEL_ID = process.env.AETHER_MODEL_ID?.trim() || 'gemini-4-hydrogen';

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

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add a valid key in Settings > Secrets to run Aether reasoning.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function summarizeOneLine(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (!compact) return 'Reasoning completed.';
  return compact.length > 220 ? `${compact.slice(0, 217)}...` : compact;
}

export class AetherBrain {
  private memory: AetherMemory;
  private tools: ToolManager;

  constructor(memory: AetherMemory, tools: ToolManager) {
    this.memory = memory;
    this.tools = tools;
  }

  async think(
    userInput: string,
    options: { googleAccessToken?: string | null; sessionId?: string } = {}
  ): Promise<BrainPacket> {
    const trimmed = userInput.trim();
    if (!trimmed) {
      throw new Error('Prompt cannot be empty.');
    }

    const startTime = performance.now();
    const sessionId = options.sessionId ?? 'default';

    // Capture explicit user preference statements automatically (replaces old Tkinter/PySide name capture)
    const nameMatch = trimmed.match(/my name is\s+([a-zA-Z0-9_-]{2,30})/i);
    if (nameMatch) {
      const capName = nameMatch[1].charAt(0).toUpperCase() + nameMatch[1].slice(1);
      this.memory.remember('user_prefs', 'name', capName);
    }

    const ai = getGeminiClient();

    // Gather three-tier memory context
    const shortTerm = this.memory.getChatHistory(12, sessionId);
    const longTerm = this.memory.listLongTerm().slice(0, 20);
    const workingMatches = this.memory.searchWorkingMemory(trimmed, 4);

    const longTermBlock = longTerm.length
      ? longTerm.map((e) => `- [${e.namespace}] ${e.key}: ${e.value}`).join('\n')
      : '- No custom rules stored yet.';
    const workingBlock = workingMatches.length
      ? workingMatches.map((w) => `- ${w.title}: ${w.content}`).join('\n')
      : '- No prior working memory notes matched.';

    const systemInstruction = [
      'You are Aether, an executive intelligence and quantitative operations engine.',
      'You operate on a Think-Act-Observe loop with real server-side tools:',
      '- Use market_quote and strategy_analyzer whenever the user asks about live prices, BTC/Bitcoin, PLTR, NVDA, Exness MT5 signals, or market predictions.',
      '- Use google_tasks to read or stage changes to the user Google Tasks lists. Note: mutations (create/update/complete/delete) stage a confirmation request for the user; never claim a task mutation is finished until the user confirms it.',
      '- Use memory_store to save user preferences/rules or search working notes.',
      '- Use file_workspace to read/write reports in the workspace sandbox.',
      '- Use system_diagnostics to inspect backend health and SQLite counts.',
      'Rules:',
      '1. Never invent live market prices or placeholder brackets like [insert price]. Always fetch real data via tools.',
      '2. When a prediction or outlook is requested, provide a grounded probabilistic scenario range with explicit key drivers and uncertainty.',
      '3. Be concise, structured, and executive-ready.',
      '',
      `Long-Term Knowledge:\n${longTermBlock}`,
      '',
      `Relevant Working Memory:\n${workingBlock}`,
    ].join('\n');

    const contents: Content[] = [];
    for (const msg of shortTerm) {
      if (msg.role === 'user' || msg.role === 'assistant') {
        contents.push({
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: msg.content.slice(0, 3000) }],
        });
      }
    }
    contents.push({
      role: 'user',
      parts: [{ text: trimmed }],
    });

    const declarations = this.tools.getFunctionDeclarations();
    const toolRuns: ToolRunRecord[] = [];
    const pendingConfirmations: PendingConfirmation[] = [];
    const liveQuotesMap = new Map<string, BrainPacket['liveQuotes'][number]>();

    let finalText = '';
    const maxRounds = 5;

    const callGeminiWithRetry = async (withTools: boolean) => {
      let lastErr: unknown;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          return await ai.models.generateContent({
            model: AETHER_MODEL_ID,
            contents,
            config: withTools
              ? { systemInstruction, tools: [{ functionDeclarations: declarations }] }
              : { systemInstruction },
          });
        } catch (err: any) {
          lastErr = err;
          const status = typeof err?.status === 'number' ? err.status : 0;
          const isTransient = status === 429 || status === 502 || status === 503 || status === 504;
          if (!isTransient || attempt === 1) {
            throw err;
          }
          await new Promise((r) => setTimeout(r, 800));
        }
      }
      throw lastErr;
    };

    for (let round = 0; round < maxRounds; round++) {
      const response = await callGeminiWithRetry(true);

      const candidateContent = response.candidates?.[0]?.content;
      const functionCalls = response.functionCalls;

      if (!functionCalls || functionCalls.length === 0) {
        finalText = (response.text ?? '').trim();
        break;
      }

      if (candidateContent) {
        contents.push(candidateContent);
      }

      const functionResponseParts: Part[] = [];
      for (const call of functionCalls) {
        const callName = call.name ?? 'unknown';
        const callArgs = (call.args ?? {}) as Record<string, unknown>;
        const { output, audit } = await this.tools.execute(callName, callArgs, {
          memory: this.memory,
          googleAccessToken: options.googleAccessToken,
        });
        toolRuns.push(audit);

        if (audit.pendingConfirmation) {
          pendingConfirmations.push(audit.pendingConfirmation);
        }

        if (callName === 'market_quote' && typeof output.price === 'number') {
          liveQuotesMap.set(String(output.symbol), {
            symbol: String(output.symbol),
            price: output.price,
            change24hPct:
              typeof output.change24hPct === 'number' ? output.change24hPct : null,
            source: String(output.source ?? 'Live Feed'),
            updatedAt: String(output.updatedAt ?? new Date().toISOString()),
          });
        }

        if (callName === 'strategy_analyzer' && Array.isArray(output.evaluations)) {
          for (const ev of output.evaluations as Array<any>) {
            liveQuotesMap.set(String(ev.symbol), {
              symbol: String(ev.symbol),
              price: Number(ev.price),
              change24hPct: null,
              signal: String(ev.signal),
              source: String(ev.source ?? 'Strategy Engine'),
              updatedAt: String(ev.updatedAt ?? new Date().toISOString()),
            });
          }
        }

        functionResponseParts.push({
          functionResponse: {
            id: call.id,
            name: callName,
            response: output,
          },
        });
      }

      contents.push({
        role: 'user',
        parts: functionResponseParts,
      });

      // On last round, force a text synthesis without tools if still looping
      if (round === maxRounds - 1) {
        const synthesis = await callGeminiWithRetry(false);
        finalText = (synthesis.text ?? '').trim();
      }
    }

    if (!finalText) {
      finalText = 'Tool execution completed, but the model returned an empty synthesis.';
    }

    // Build structured telemetry packet for Omni Display
    const liveQuotes = Array.from(liveQuotesMap.values());
    let marketAnalysis = 'No live market probe required for this request.';
    if (liveQuotes.length > 0) {
      marketAnalysis = liveQuotes
        .map((q) => {
          const sig = q.signal ? ` · Signal: ${q.signal}` : '';
          return `${q.symbol}: $${q.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${sig} (${q.source})`;
        })
        .join(' | ');
    }

    const lowerInput = trimmed.toLowerCase();
    const wantsForecast =
      /(predict|forecast|outlook|target|where will|price|btc|nvda|pltr|strategy)/.test(lowerInput);
    let prediction = 'Not requested.';
    let confidence = 78;

    if (wantsForecast && liveQuotes.length > 0) {
      const lead = liveQuotes[0];
      const low = (lead.price * 0.97).toFixed(2);
      const high = (lead.price * 1.03).toFixed(2);
      prediction = `${lead.symbol} 24h scenario envelope $${low} - $${high} anchored at $${lead.price.toFixed(2)}.`;
      confidence = 68;
    } else if (wantsForecast) {
      prediction = 'Qualitative scenario forecast generated from executive context.';
      confidence = 62;
    } else if (toolRuns.some((t) => t.status === 'error')) {
      confidence = 54;
    }

    const latencyMs = Math.round(performance.now() - startTime);
    const packet: BrainPacket = {
      reasoning: summarizeOneLine(finalText),
      marketAnalysis,
      prediction,
      response: finalText,
      confidence,
      latencyMs,
      modelId: AETHER_MODEL_ID,
      toolRuns,
      pendingConfirmations,
      liveQuotes,
    };

    this.memory.saveChat('user', trimmed, null, sessionId);
    this.memory.saveChat('assistant', finalText, packet as unknown as Record<string, unknown>, sessionId);

    // Record concise working memory entry for complex/strategy interactions
    if (toolRuns.length > 0) {
      this.memory.addWorkingMemory(
        `turn_${Date.now()}`,
        trimmed.slice(0, 60),
        summarizeOneLine(finalText),
        toolRuns.map((t) => t.toolName)
      );
    }

    return packet;
  }

  async getMarketOverview() {
    const quotes = await Promise.allSettled(
      DEFAULT_WATCHLIST.map(async (sym) => {
        const quote = await getLiveMarketQuote(sym, 'M5');
        const strategy = evaluateCandlestickStrategy(quote, 'M5');
        return { quote, strategy };
      })
    );

    const items: Array<{ quote: any; strategy: any }> = [];
    const errors: Array<{ symbol: string; error: string }> = [];

    quotes.forEach((res, idx) => {
      if (res.status === 'fulfilled') {
        items.push(res.value);
      } else {
        errors.push({
          symbol: DEFAULT_WATCHLIST[idx],
          error: res.reason instanceof Error ? res.reason.message : String(res.reason),
        });
      }
    });

    return { items, errors, updatedAt: new Date().toISOString() };
  }
}
