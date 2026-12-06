import { Project, ViewState } from '../types';

export type PersistedAppState = {
  currentView: ViewState;
  activeProjectId: string | null;
  activeFileId: string | null;
  /** @deprecated superseded by filePanelOpen; kept for old saved state. */
  sidebarCollapsed?: boolean;
  filePanelOpen?: boolean;
  rightPanelOpen?: boolean;
  /** Open tabs (current file per tab) for the active project. */
  tabs?: Array<{ fileId: string | null; pinned: boolean }>;
  activeTabIndex?: number;
  /** Bookmarked file ids, per project id. */
  bookmarks?: Record<string, string[]>;
  /** Split-pane layout + each pane's tabs (see hooks/useWorkspace). */
  workspace?: PersistedWorkspaceState;
  /** Every project's last layout, so switching back restores its tabs. */
  workspaces?: Record<string, PersistedWorkspaceState>;
  /** Recently opened file ids, per project id. */
  recentFiles?: Record<string, string[]>;
};

export type PersistedWorkspaceState = {
  layout: unknown;
  panes: Record<string, { tabs: Array<{ fileId: string | null; pinned: boolean }>; activeIndex: number }>;
  activePaneId: string;
};

export interface AuthUser {
  id: string;
  username: string;
  isAdmin: boolean;
}

export interface AdminUser {
  id: string;
  username: string;
  isAdmin: boolean;
  createdAt: number;
}

export interface AuthResult {
  token: string;
  user: AuthUser;
}

const TOKEN_KEY = 'devarchitect-token';

let authToken: string | null = null;
try {
  authToken = window.localStorage.getItem(TOKEN_KEY);
} catch {
  authToken = null;
}

export const getAuthToken = () => authToken;

export const setAuthToken = (token: string | null) => {
  authToken = token;
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Storage unavailable (private mode, etc.) — token stays in memory only.
  }
};

// Called on any 401 so the app can drop back to the login screen.
let unauthorizedHandler: (() => void) | null = null;
export const setUnauthorizedHandler = (handler: (() => void) | null) => {
  unauthorizedHandler = handler;
};

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
  // Only declare JSON when there is a body: Fastify rejects an empty body
  // sent as application/json with a 400 (bodyless DELETE/POST requests).
  const headers: Record<string, string> = {};
  if (init?.body !== undefined && init?.body !== null) {
    headers['Content-Type'] = 'application/json';
  }
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  const res = await fetch(`/api${path}`, { ...init, headers });
  if (res.status === 401 && authToken) {
    unauthorizedHandler?.();
  }
  if (!res.ok) {
    let message = `API request failed: ${init?.method || 'GET'} ${path} -> ${res.status}`;
    try {
      const body = await res.json();
      // Our routes send { error }; Fastify's built-in errors send
      // { error: 'Bad Request', message: '<detail>' }, so prefer the detail.
      if (body?.message) message = body.message;
      else if (body?.error) message = body.error;
    } catch {
      // Non-JSON error body — keep the status-based message.
    }
    throw new ApiError(message, res.status);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return res.json() as Promise<T>;
};

export const api = {
  // True while the DB has zero users — the next register creates the admin.
  setupStatus: () => request<{ needsSetup: boolean }>('/auth/setup'),
  register: (username: string, password: string) =>
    request<AuthResult>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  login: (username: string, password: string) =>
    request<AuthResult>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  me: () => request<{ user: AuthUser }>('/auth/me'),
  adminListUsers: () => request<AdminUser[]>('/users'),
  adminCreateUser: (username: string, password: string, isAdmin: boolean) =>
    request<AdminUser>('/users', {
      method: 'POST',
      body: JSON.stringify({ username, password, isAdmin }),
    }),
  adminUpdateUser: (id: string, patch: { password?: string; isAdmin?: boolean }) =>
    request<{ ok: boolean }>(`/users/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  adminDeleteUser: (id: string) =>
    request<{ ok: boolean }>(`/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listProjects: () => request<Project[]>('/projects'),
  saveProject: (project: Project) =>
    request<Project>(`/projects/${encodeURIComponent(project.id)}`, {
      method: 'PUT',
      body: JSON.stringify(project),
    }),
  deleteProject: (id: string) =>
    request<void>(`/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  loadAppState: () => request<PersistedAppState | null>('/state'),
  saveAppState: (state: PersistedAppState) =>
    request<{ ok: boolean }>('/state', { method: 'PUT', body: JSON.stringify(state) }),
};
