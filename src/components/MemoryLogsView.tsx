import { useState, FormEvent } from 'react';
import { Database, FolderOpen, Plus, Trash2 } from 'lucide-react';
import { MemoryStatePayload } from '../types/aether';

interface MemoryLogsViewProps {
  memoryState: MemoryStatePayload | null;
  onRemember: (namespace: string, key: string, value: string) => Promise<void>;
  onForget: (namespace: string, key: string) => Promise<void>;
}

export function MemoryLogsView({
  memoryState,
  onRemember,
  onForget,
}: MemoryLogsViewProps) {
  const [namespace, setNamespace] = useState('user_prefs');
  const [keyName, setKeyName] = useState('');
  const [value, setValue] = useState('');

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!namespace.trim() || !keyName.trim() || !value.trim()) return;
    await onRemember(namespace.trim(), keyName.trim(), value.trim());
    setKeyName('');
    setValue('');
  };

  const stats = memoryState?.stats;

  return (
    <div className="space-y-6">
      {/* Memory Tier Counters */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <div className="rounded-xl border border-slate-800 bg-[#111a24] p-4">
          <p className="text-xs text-slate-400">Short-Term Session</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
            {stats?.chatCount ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#111a24] p-4">
          <p className="text-xs text-slate-400">Working Memory Notes</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
            {stats?.workingCount ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#111a24] p-4">
          <p className="text-xs text-slate-400">Long-Term Rules</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
            {stats?.longTermCount ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-[#111a24] p-4">
          <p className="text-xs text-slate-400">Tool Audit Records</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-slate-100 tabular-nums">
            {stats?.toolCount ?? 0}
          </p>
        </div>
      </div>

      {/* Long-Term Knowledge */}
      <section className="rounded-xl border border-slate-800 bg-[#111a24] p-6">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-sky-400" />
          <h2 className="text-base font-semibold text-slate-100">Long-Term Knowledge (SQLite)</h2>
        </div>

        <form onSubmit={handleAdd} className="mt-4 flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={namespace}
            onChange={(e) => setNamespace(e.target.value)}
            placeholder="Namespace"
            className="w-40 rounded-lg border border-slate-700 bg-[#0b1118] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          />
          <input
            type="text"
            value={keyName}
            onChange={(e) => setKeyName(e.target.value)}
            placeholder="Key (e.g. risk_limit)"
            className="w-48 rounded-lg border border-slate-700 bg-[#0b1118] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          />
          <input
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Rule or preference value..."
            className="min-w-[220px] flex-1 rounded-lg border border-slate-700 bg-[#0b1118] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!keyName.trim() || !value.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Save Rule
          </button>
        </form>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="py-2.5 pr-4 font-medium">Namespace</th>
                <th className="px-4 py-2.5 font-medium">Key</th>
                <th className="px-4 py-2.5 font-medium">Value</th>
                <th className="py-2.5 pl-4 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {(memoryState?.longTermMemory ?? []).map((entry) => (
                <tr key={entry.id}>
                  <td className="py-2.5 pr-4 font-mono text-slate-400">{entry.namespace}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-200">{entry.key}</td>
                  <td className="px-4 py-2.5 text-slate-300">{entry.value}</td>
                  <td className="py-2.5 pl-4 text-right">
                    <button
                      type="button"
                      onClick={() => onForget(entry.namespace, entry.key)}
                      aria-label={`Delete ${entry.key}`}
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Working Memory */}
        <section className="rounded-xl border border-slate-800 bg-[#111a24] p-6">
          <h2 className="text-sm font-semibold text-slate-100">Working Memory Notes</h2>
          {!memoryState?.workingMemory.length ? (
            <p className="mt-3 text-xs text-slate-400">
              Working memory notes are indexed automatically as Aether executes tools.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-slate-800">
              {memoryState.workingMemory.map((note) => (
                <div key={note.id} className="py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-200">{note.title}</span>
                    <span className="font-mono text-slate-500 tabular-nums">
                      {new Date(note.created_at).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-400">{note.content}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Workspace Sandbox Files */}
        <section className="rounded-xl border border-slate-800 bg-[#111a24] p-6">
          <div className="flex items-center gap-2">
            <FolderOpen className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-100">Workspace Sandbox Files</h2>
          </div>
          {!memoryState?.workspaceFiles.length ? (
            <p className="mt-3 text-xs text-slate-400">
              Files created by Aether via the file_workspace tool appear here.
            </p>
          ) : (
            <div className="mt-4 divide-y divide-slate-800 font-mono text-xs tabular-nums">
              {memoryState.workspaceFiles.map((f) => (
                <div key={f.name} className="flex items-center justify-between py-2.5">
                  <span className="text-slate-200">{f.name}</span>
                  <span className="text-slate-400">{f.size} B</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
