import { Request, Response, Router } from 'express';

const TASKS_API_BASE = 'https://tasks.googleapis.com/tasks/v1';

function extractBearerToken(req: Request): string | null {
  const header = req.header('X-Google-Access-Token');
  if (!header) return null;
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : header.trim();
  return token.length > 0 ? token : null;
}

function safeProxyStatus(status: number): number {
  if (status === 502 || status === 503 || status === 504) {
    return 500;
  }
  return status;
}

async function forwardTasksRequest(
  path: string,
  token: string,
  init: RequestInit = {}
): Promise<{ status: number; data: any }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${TASKS_API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
    if (res.status === 204) {
      return { status: 204, data: { deleted: true } };
    }
    const text = await res.text();
    let parsed: any = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text };
    }
    return { status: res.status, data: parsed };
  } finally {
    clearTimeout(timer);
  }
}

export async function listGoogleTaskLists(token: string) {
  return forwardTasksRequest('/users/@me/lists', token);
}

export async function listGoogleTasks(token: string, listId = '@default', showCompleted = true) {
  const safeListId = encodeURIComponent(listId);
  const query = `?showCompleted=${showCompleted ? 'true' : 'false'}&showHidden=${showCompleted ? 'true' : 'false'}&maxResults=100`;
  return forwardTasksRequest(`/lists/${safeListId}/tasks${query}`, token);
}

export async function createGoogleTask(
  token: string,
  listId: string,
  payload: { title: string; notes?: string; due?: string }
) {
  const safeListId = encodeURIComponent(listId || '@default');
  return forwardTasksRequest(`/lists/${safeListId}/tasks`, token, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateGoogleTask(
  token: string,
  listId: string,
  taskId: string,
  payload: { title?: string; notes?: string; status?: 'needsAction' | 'completed'; due?: string }
) {
  const safeListId = encodeURIComponent(listId || '@default');
  const safeTaskId = encodeURIComponent(taskId);
  return forwardTasksRequest(`/lists/${safeListId}/tasks/${safeTaskId}`, token, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function deleteGoogleTask(token: string, listId: string, taskId: string) {
  const safeListId = encodeURIComponent(listId || '@default');
  const safeTaskId = encodeURIComponent(taskId);
  return forwardTasksRequest(`/lists/${safeListId}/tasks/${safeTaskId}`, token, {
    method: 'DELETE',
  });
}

export function createTasksRouter(): Router {
  const router = Router();

  router.get('/lists', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Sign in with Google to access Google Tasks.' });
      return;
    }
    try {
      const result = await listGoogleTaskLists(token);
      res.status(safeProxyStatus(result.status)).json(result.data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to reach Google Tasks API' });
    }
  });

  router.get('/lists/:listId/tasks', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Sign in with Google to access Google Tasks.' });
      return;
    }
    const listId = String(req.params.listId ?? '@default');
    const showCompleted = req.query.showCompleted !== 'false';
    try {
      const result = await listGoogleTasks(token, listId, showCompleted);
      res.status(safeProxyStatus(result.status)).json(result.data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch tasks' });
    }
  });

  router.post('/lists/:listId/tasks', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Sign in with Google to modify Google Tasks.' });
      return;
    }
    const { title, notes, due, confirmed } = req.body ?? {};
    if (confirmed !== true) {
      res.status(400).json({ error: 'Explicit user confirmation is required before creating a Google Task.' });
      return;
    }
    if (typeof title !== 'string' || !title.trim()) {
      res.status(400).json({ error: 'Task title is required.' });
      return;
    }
    const listId = String(req.params.listId ?? '@default');
    try {
      const payload: { title: string; notes?: string; due?: string } = { title: title.trim() };
      if (typeof notes === 'string' && notes.trim()) payload.notes = notes.trim();
      if (typeof due === 'string' && due.trim()) payload.due = due.trim();
      const result = await createGoogleTask(token, listId, payload);
      res.status(safeProxyStatus(result.status)).json(result.data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create task' });
    }
  });

  router.patch('/lists/:listId/tasks/:taskId', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Sign in with Google to update Google Tasks.' });
      return;
    }
    const { title, notes, status, due, confirmed } = req.body ?? {};
    if (confirmed !== true) {
      res.status(400).json({ error: 'Explicit user confirmation is required before updating a Google Task.' });
      return;
    }
    const listId = String(req.params.listId ?? '@default');
    const taskId = String(req.params.taskId ?? '');
    if (!taskId) {
      res.status(400).json({ error: 'Task ID is required.' });
      return;
    }
    try {
      const payload: { title?: string; notes?: string; status?: 'needsAction' | 'completed'; due?: string } = {};
      if (typeof title === 'string') payload.title = title.trim();
      if (typeof notes === 'string') payload.notes = notes;
      if (status === 'needsAction' || status === 'completed') payload.status = status;
      if (typeof due === 'string') payload.due = due;
      const result = await updateGoogleTask(token, listId, taskId, payload);
      res.status(safeProxyStatus(result.status)).json(result.data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update task' });
    }
  });

  router.delete('/lists/:listId/tasks/:taskId', async (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Sign in with Google to delete Google Tasks.' });
      return;
    }
    if (req.body?.confirmed !== true && req.query.confirmed !== 'true') {
      res.status(400).json({ error: 'Explicit user confirmation is required before deleting a Google Task.' });
      return;
    }
    const listId = String(req.params.listId ?? '@default');
    const taskId = String(req.params.taskId ?? '');
    try {
      const result = await deleteGoogleTask(token, listId, taskId);
      res.status(safeProxyStatus(result.status)).json(result.data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete task' });
    }
  });

  return router;
}
