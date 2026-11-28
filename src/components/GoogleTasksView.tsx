import { useState, useEffect, useCallback, FormEvent, ReactNode } from 'react';
import { authenticatedFetch } from '../lib/firebase';
import { Check, Plus, RefreshCw, Search, Trash2, Edit3, X } from 'lucide-react';
import { GoogleTaskItem, GoogleTaskList } from '../types/aether';
import { GoogleSignInButton } from './GoogleSignInButton';
import { ConfirmationRequest } from './ConfirmActionModal';

interface GoogleTasksViewProps {
  accessToken: string | null;
  needsAuth: boolean;
  isLoggingIn: boolean;
  onGoogleLogin: () => Promise<void>;
  onRequestConfirm: (req: ConfirmationRequest) => void;
  refreshSignal: number;
}

export function GoogleTasksView({
  accessToken,
  needsAuth,
  isLoggingIn,
  onGoogleLogin,
  onRequestConfirm,
  refreshSignal,
}: GoogleTasksViewProps) {
  const [lists, setLists] = useState<GoogleTaskList[]>([]);
  const [selectedListId, setSelectedListId] = useState<string>('@default');
  const [tasks, setTasks] = useState<GoogleTaskItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'needsAction' | 'completed'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [newTitle, setNewTitle] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [editingNotes, setEditingNotes] = useState('');

  const loadTasksData = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setError(null);
    try {
      const listsRes = await authenticatedFetch('/api/tasks/lists', {
        headers: { 'X-Google-Access-Token': `Bearer ${accessToken}` },
      });
      const listsData = await listsRes.json();
      if (!listsRes.ok) {
        throw new Error(listsData?.error?.message ?? listsData?.error ?? 'Unable to load Google Task lists.');
      }
      const loadedLists: GoogleTaskList[] = listsData.items ?? [];
      setLists(loadedLists);

      const targetList =
        selectedListId === '@default' && loadedLists.length > 0
          ? loadedLists[0].id
          : selectedListId;
      if (targetList !== selectedListId) {
        setSelectedListId(targetList);
      }

      const tasksRes = await authenticatedFetch(
        `/api/tasks/lists/${encodeURIComponent(targetList)}/tasks?showCompleted=true`,
        {
          headers: { 'X-Google-Access-Token': `Bearer ${accessToken}` },
        }
      );
      const tasksData = await tasksRes.json();
      if (!tasksRes.ok) {
        throw new Error(tasksData?.error?.message ?? tasksData?.error ?? 'Unable to load Google Tasks.');
      }
      setTasks(tasksData.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [accessToken, selectedListId]);

  useEffect(() => {
    if (accessToken && !needsAuth) {
      loadTasksData();
    }
  }, [accessToken, needsAuth, loadTasksData, refreshSignal]);

  if (needsAuth || !accessToken) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#111a24] p-10">
        <div className="max-w-lg">
          <h1 className="text-lg font-semibold text-slate-100">Google Tasks Integration</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            Connect your Google account to view task lists, track executive action items, and let
            Aether stage task updates with your explicit approval before any change is applied.
          </p>
          <div className="mt-6">
            <GoogleSignInButton onClick={onGoogleLogin} disabled={isLoggingIn} />
          </div>
        </div>
      </div>
    );
  }

  const handleCreateSubmit = (e: FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    const notes = newNotes.trim();
    const activeListTitle = lists.find((l) => l.id === selectedListId)?.title ?? 'Default List';

    onRequestConfirm({
      title: 'Create Google Task?',
      description: `Add "${title}" to your Google Tasks list "${activeListTitle}".`,
      details: [
        { label: 'List', value: activeListTitle },
        { label: 'Title', value: title },
        ...(notes ? [{ label: 'Notes', value: notes }] : []),
      ],
      confirmLabel: 'Create Task',
      onConfirm: async () => {
        const res = await authenticatedFetch(
          `/api/tasks/lists/${encodeURIComponent(selectedListId)}/tasks`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Google-Access-Token': `Bearer ${accessToken}`,
            },
            body: JSON.stringify({ title, notes, confirmed: true }),
          }
        );
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error?.message ?? data?.error ?? 'Failed to create task.');
        }
        setNewTitle('');
        setNewNotes('');
        await loadTasksData();
      },
    });
  };

  const handleToggleComplete = (task: GoogleTaskItem) => {
    const nextStatus = task.status === 'completed' ? 'needsAction' : 'completed';
    onRequestConfirm({
      title: nextStatus === 'completed' ? 'Complete Google Task?' : 'Reopen Google Task?',
      description:
        nextStatus === 'completed'
          ? `Mark "${task.title}" as completed in Google Tasks?`
          : `Mark "${task.title}" as pending action again in Google Tasks?`,
      details: [
        { label: 'Task', value: task.title },
        { label: 'New Status', value: nextStatus === 'completed' ? 'Completed' : 'Needs Action' },
      ],
      confirmLabel: nextStatus === 'completed' ? 'Mark Completed' : 'Reopen Task',
      onConfirm: async () => {
        const res = await authenticatedFetch(
          `/api/tasks/lists/${encodeURIComponent(selectedListId)}/tasks/${encodeURIComponent(task.id)}`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              'X-Google-Access-Token': `Bearer ${accessToken}`,
            },
            body: JSON.stringify({ status: nextStatus, confirmed: true }),
          }
        );
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error?.message ?? data?.error ?? 'Failed to update task.');
        }
        await loadTasksData();
      },
    });
  };

  const handleSaveEdit = (task: GoogleTaskItem) => {
    const title = editingTitle.trim();
    if (!title) return;
    onRequestConfirm({
      title: 'Update Google Task?',
      description: `Save changes to "${task.title}" in Google Tasks?`,
      details: [
        { label: 'Previous Title', value: task.title },
        { label: 'New Title', value: title },
      ],
      confirmLabel: 'Save Changes',
      onConfirm: async () => {
        const res = await authenticatedFetch(
          `/api/tasks/lists/${encodeURIComponent(selectedListId)}/tasks/${encodeURIComponent(task.id)}`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              'X-Google-Access-Token': `Bearer ${accessToken}`,
            },
            body: JSON.stringify({ title, notes: editingNotes, confirmed: true }),
          }
        );
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error?.message ?? data?.error ?? 'Failed to update task.');
        }
        setEditingTaskId(null);
        await loadTasksData();
      },
    });
  };

  const handleDeleteTask = (task: GoogleTaskItem) => {
    onRequestConfirm({
      title: 'Delete Google Task?',
      description: `Permanently delete "${task.title}" from Google Tasks? This action cannot be undone.`,
      details: [{ label: 'Task', value: task.title }],
      confirmLabel: 'Delete Task',
      destructive: true,
      onConfirm: async () => {
        const res = await authenticatedFetch(
          `/api/tasks/lists/${encodeURIComponent(selectedListId)}/tasks/${encodeURIComponent(task.id)}`,
          {
            method: 'DELETE',
            headers: {
              'Content-Type': 'application/json',
              'X-Google-Access-Token': `Bearer ${accessToken}`,
            },
            body: JSON.stringify({ confirmed: true }),
          }
        );
        if (!res.ok && res.status !== 204) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data?.error?.message ?? data?.error ?? 'Failed to delete task.');
        }
        await loadTasksData();
      },
    });
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const queryTerms = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : [];

  const filteredTasks = tasks.filter((t) => {
    if (filter !== 'all' && t.status !== filter) return false;
    if (queryTerms.length > 0) {
      const dueText = t.due ? new Date(t.due).toLocaleDateString() : '';
      const haystack = `${t.title}\n${t.notes ?? ''}\n${dueText}`.toLowerCase();
      return queryTerms.every((term) => haystack.includes(term));
    }
    return true;
  });

  const highlightMatches = (text: string): ReactNode => {
    if (!queryTerms.length || !text) return text;
    const escaped = queryTerms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
    const parts = text.split(regex);
    return parts.map((part, idx) =>
      queryTerms.some((term) => part.toLowerCase() === term) ? (
        <mark key={idx} className="rounded bg-sky-500/25 px-0.5 text-sky-200">
          {part}
        </mark>
      ) : (
        part
      )
    );
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Task Lists Sidebar */}
      <aside className="rounded-xl border border-slate-800 bg-[#111a24] p-5 lg:col-span-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-300">Task Lists</h2>
          <button
            type="button"
            onClick={loadTasksData}
            disabled={loading}
            aria-label="Refresh Google Tasks"
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="mt-4 space-y-1">
          {lists.map((list) => (
            <button
              key={list.id}
              type="button"
              onClick={() => setSelectedListId(list.id)}
              className={`w-full rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                selectedListId === list.id
                  ? 'bg-sky-600/20 font-medium text-sky-300'
                  : 'text-slate-300 hover:bg-slate-800/60'
              }`}
            >
              {list.title}
            </button>
          ))}
        </div>
      </aside>

      {/* Tasks Workspace */}
      <section className="rounded-xl border border-slate-800 bg-[#111a24] p-6 lg:col-span-9">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h1 className="text-lg font-semibold text-slate-100">
              {lists.find((l) => l.id === selectedListId)?.title ?? 'Google Tasks'}
            </h1>
            <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
              {filteredTasks.length} visible · {tasks.filter((t) => t.status === 'needsAction').length} pending
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && searchQuery) {
                    setSearchQuery('');
                  }
                }}
                aria-label="Search tasks by title or content"
                placeholder="Search title or content..."
                className="w-56 rounded-lg border border-slate-700 bg-[#0b1118] py-1.5 pl-8 pr-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1.5 rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-[#0b1118] p-1">
              {(['all', 'needsAction', 'completed'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    filter === tab
                      ? 'bg-slate-800 text-slate-100'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab === 'all' ? 'All' : tab === 'needsAction' ? 'Pending' : 'Completed'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* New Task Form */}
        <form onSubmit={handleCreateSubmit} className="mt-5 flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="New Google Task title..."
            className="min-w-[220px] flex-1 rounded-lg border border-slate-700 bg-[#0b1118] px-3.5 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
          <input
            type="text"
            value={newNotes}
            onChange={(e) => setNewNotes(e.target.value)}
            placeholder="Optional notes..."
            className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-[#0b1118] px-3.5 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newTitle.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            Add Task
          </button>
        </form>

        {error && (
          <div className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">
            {error}
          </div>
        )}

        <div className="mt-5 divide-y divide-slate-800">
          {loading && tasks.length === 0 ? (
            <div className="space-y-3 py-4">
              {[1, 2, 3].map((row) => (
                <div key={row} className="h-11 animate-pulse rounded-lg bg-slate-800/60" />
              ))}
            </div>
          ) : filteredTasks.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-slate-400">
                {normalizedQuery
                  ? `No tasks match "${searchQuery.trim()}".`
                  : 'No tasks match this view. Add a task above or switch lists.'}
              </p>
              {(normalizedQuery || filter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setFilter('all');
                  }}
                  className="mt-3 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                >
                  Reset Search &amp; Filters
                </button>
              )}
            </div>
          ) : (
            filteredTasks.map((task) => {
              const isCompleted = task.status === 'completed';
              const isEditing = editingTaskId === task.id;

              return (
                <div key={task.id} className="flex items-start justify-between gap-4 py-3.5">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <button
                      type="button"
                      onClick={() => handleToggleComplete(task)}
                      aria-label={isCompleted ? 'Reopen task' : 'Complete task'}
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
                        isCompleted
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-400'
                          : 'border-slate-600 hover:border-sky-400'
                      }`}
                    >
                      {isCompleted && <Check className="h-3.5 w-3.5" />}
                    </button>

                    {isEditing ? (
                      <div className="flex-1 space-y-2">
                        <input
                          type="text"
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          className="w-full rounded-md border border-slate-700 bg-[#0b1118] px-3 py-1.5 text-sm text-slate-100"
                        />
                        <input
                          type="text"
                          value={editingNotes}
                          onChange={(e) => setEditingNotes(e.target.value)}
                          placeholder="Notes"
                          className="w-full rounded-md border border-slate-700 bg-[#0b1118] px-3 py-1.5 text-xs text-slate-200"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleSaveEdit(task)}
                            className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-500"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTaskId(null)}
                            className="rounded-md border border-slate-700 px-3 py-1 text-xs text-slate-300 hover:bg-slate-800"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm ${
                            isCompleted ? 'text-slate-500 line-through' : 'text-slate-100'
                          }`}
                        >
                          {highlightMatches(task.title)}
                        </p>
                        {task.notes && (
                          <p className="mt-0.5 text-xs text-slate-400">
                            {highlightMatches(task.notes)}
                          </p>
                        )}
                        {task.due && (
                          <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                            Due {new Date(task.due).toLocaleDateString()}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {!isEditing && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingTaskId(task.id);
                          setEditingTitle(task.title);
                          setEditingNotes(task.notes ?? '');
                        }}
                        aria-label="Edit task"
                        className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteTask(task)}
                        aria-label="Delete task"
                        className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
