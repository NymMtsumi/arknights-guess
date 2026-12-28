'use client';

import { getServerUrl, isPreview } from '@/config/endpoints';
export { getServerUrl } from '@/config/endpoints';
import { forgetSyncedHistory, migrateGuestHistory } from './stats/migration';
import { errorMessage } from './error-utils';

const TOKEN_KEY = 'arknights-auth-token';
const USER_KEY = 'arknights-auth-user';

export interface AuthUser {
  username: string;
  userId: number;
  // server 对未设置字段返回 null（见 /api/login、/api/me），不是 undefined ——
  // 所以这里显式允许 null，避免用 `as` 把 null 硬塞进 string。
  displayId?: string | null;
  email?: string | null;
  nickname?: string | null;
  role?: string | null;
  email_verified?: boolean | null;
}

export interface ServerStats {
  totalGames: number;
  wins: number;
  losses: number;
  totalGuesses: number;
  bestScore: number;
  /**
   * 口径明细：上面的聚合值按模式拆开。
   * 聚合是「经典 + 多人 + 每日」，而排行榜每个 tab 只取其中一个 ——
   * 有了它，统计页才能把总数逐项对到排行榜的三个 tab 上。
   * 可选：老后端不返回该字段。
   */
  byMode?: { single: number; multi: number; daily: number };
}

export interface MeResponse {
  username: string;
  displayId: string | null;
  nickname: string | null;
  player_key: string | null;
  email: string | null;
  email_verified: boolean;
  role: string;
  created_at: string;
  stats: ServerStats;
}

/** 登录接口的响应体（形状以 server 的 /api/login 为准） */
interface LoginResponse {
  token: string;
  username: string;
  userId: number;
  displayId?: string;
  role: string;
  nickname: string | null;
  player_key: string | null;
  email: string | null;
  email_verified: boolean;
}

export type UpdateProfileResponse = {
  username: string;
  nickname: string | null;
  email: string | null;
  email_verified: boolean;
  created_at: string;
};

export function getToken(): string | null {
  if (typeof window === 'undefined' || isPreview()) return null;
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}

export function setToken(token: string): void {
  if (typeof window === 'undefined') return;
  try { localStorage.setItem(TOKEN_KEY, token); } catch {}
}

export function clearToken(): void {
  if (typeof window === 'undefined') return;
  try { localStorage.removeItem(TOKEN_KEY); } catch {}
}

// 对同一份存储返回稳定引用，其他标签页切换账号后按新值刷新。
let cachedRaw: string | null | undefined;
let cachedUser: AuthUser | null = null;

export function getUser(): AuthUser | null {
  if (typeof window === 'undefined' || isPreview()) return null;
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (raw !== cachedRaw) {
      cachedUser = raw ? JSON.parse(raw) : null;
      cachedRaw = raw;
    }
    return cachedUser;
  } catch { return null; }
}

export function setUser(user: AuthUser): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = JSON.stringify(user);
    localStorage.setItem(USER_KEY, raw);
    cachedRaw = raw;
    cachedUser = user;
  } catch { /* 下次读取以实际存储为准。 */ }
}

export function clearUser(): void {
  if (typeof window === 'undefined') return;
  cachedUser = null;
  cachedRaw = undefined;
  try { localStorage.removeItem(USER_KEY); } catch {}
}

export function clearAuth(): void {
  clearToken();
  clearUser();
}

/**
 * SECURITY NOTE: JWT stored in localStorage — readable by any JS on the page (XSS risk).
 * This is an inherent limitation of static export (no SSR for httpOnly cookies).
 * Mitigations layered:
 *   - Server sets token as HttpOnly cookie too (auto-sent with requests when credentials: 'include')
 *   - Server JWT expires in 30 days (cookie Max-Age also 30 days)
 *   - apiCall() and getAuthHeaders() warn when token is within 1 day of expiry
 *   - Server validates token_version on each request (password change = force logout)
 *
 * DO NOT switch to cookie-only auth — localStorage is required for Bearer token with static export.
 * The HttpOnly cookie serves as a secondary channel; apiCall uses the Authorization header from localStorage.
 */

/** Decode JWT payload without verification (client-side expiry check only) */
function decodeJwtPayload(token: string): { exp?: number; iat?: number } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '==='.slice(0, (4 - base64.length % 4) % 4);
    const json = atob(padded);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/**
 * Get auth headers for API requests (internal — use apiCall() instead).
 * Includes Bearer token from localStorage and warns if token is about to expire.
 */
function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const token = getToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
    // Warn if token expires within 1 day (86,400 seconds)
    const payload = decodeJwtPayload(token);
    if (payload?.exp) {
      const expiresAt = payload.exp * 1000; // JWT exp is in seconds
      const oneDayMs = 86_400_000;
      if (expiresAt - Date.now() < oneDayMs) {
        console.warn('[Auth] JWT token expires soon (within 1 day). Consider re-logging in.');
      }
    }
  }
  return headers;
}

/** 检测是否为鉴权错误（401），供调用方处理过期登录 */
export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthError';
  }
}

/**
 * Centralized API caller. All server requests should go through this function.
 * @param path - API path starting with / (e.g. '/api/me')
 * @param options - fetch options; method defaults to 'GET'
 */
export async function apiCall<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const base = getServerUrl();
  const { method: optMethod, headers: optHeaders, ...restOptions } = options;
  const method = optMethod || 'GET';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((optHeaders as Record<string, string>) || {}),
    ...getAuthHeaders(), // 后展开覆盖，防止 caller 注入假 Authorization（authHeaders 仅含 Authorization）
  };

  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method,
      ...restOptions,
      headers,
      credentials: isPreview() ? 'omit' : 'include',
    });
  } catch (fetchErr) {
    // NOTE: Hardcoded Chinese error messages bypass i18n.
    // Acceptable trade-off: these are network/server errors where i18n context may be unavailable.
    const message = errorMessage(fetchErr);
    throw new Error(message === 'Failed to fetch'
      ? '网络连接失败，请刷新页面后重试'
      : (message || '网络错误'));
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    // 非 JSON 响应（如 502/504 网关错误 HTML）
    throw new Error(`服务器错误 (${res.status})，请稍后再试`);
  }
  // 服务端错误体至少是 `{ error: string }`；成功体的形状由调用方用泛型 `T` 声明。
  const body = (data && typeof data === 'object' ? data : {}) as { error?: string; [key: string]: unknown };
  if (!res.ok) {
    if (res.status === 401) {
      throw new AuthError(body.error || '登录已过期，请重新登录');
    }
    // 把状态码与响应体挂到 Error 上。**纯附加**：既有调用方一律只读 message，
    // 行为逐字不变；需要区分「是哪一类失败」的调用方才用得上。
    // 当前的动因是每日挑战：会话被 TTL 清扫后再猜会拿到 409 { voided:true }，
    // 只透传 message 的话调用方没法把它和普通失败区分开，页面会一直停在
    // 「可玩但一点就报错」的状态（见 daily-store 的 submitGuess）。
    const err = new Error(body.error || `HTTP ${res.status}`) as Error & { status?: number; data?: unknown };
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data as T;
}

// ===== 注册 =====
// 不会自动登录——用户需要先去邮箱点击验证链接。
export async function register(username: string, password: string, email: string): Promise<{ ok: boolean; message: string }> {
  const data = await apiCall<{ ok: boolean; message: string }>('/api/register', {
    method: 'POST',
    body: JSON.stringify({ username, password, email }),
  });
  return data;
}

// ===== 忘记密码 =====
export async function forgotPassword(email: string): Promise<{ ok: boolean; message: string }> {
  const data = await apiCall<{ ok: boolean; message: string }>('/api/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
  return data;
}

// ===== 重置密码 =====
export async function resetPassword(token: string, password: string): Promise<{ ok: boolean; message: string }> {
  const data = await apiCall<{ ok: boolean; message: string }>('/api/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, password }),
  });
  return data;
}

// ===== 登录 =====
// 仅支持邮箱登录
export async function login(identifier: string, password: string): Promise<LoginResponse> {
  const data = await apiCall<LoginResponse>('/api/login', {
    method: 'POST',
    body: JSON.stringify({ username: identifier, password }),
  });
  await acceptLogin(data);
  return data;
}

// 登录和验证邮件后的自动登录共享同一条迁移路径。
export async function acceptLogin(data: LoginResponse) {
  const oldGuest = !getUser() && !getToken() ? getPlayerKey() : null;
  setToken(data.token);
  setUser({
    username: data.username, userId: data.userId, displayId: data.displayId, email: data.email,
    nickname: data.nickname, role: data.role, email_verified: data.email_verified,
  });
  const account = data.player_key;
  if (!account || getToken() !== data.token) return;

  // 游客标识的归属须经服务端确认。网络中断或限流时，仅原账号下次登录重试。
  const key = 'arknights-pending-guest-' + account;
  const pending = new Set<string>();
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(saved)) {
      for (const candidate of saved) {
        if (typeof candidate === 'string' && candidate && candidate !== account) pending.add(candidate);
      }
    }
  } catch { /* 损坏的标记不作为导入凭据。 */ }
  if (oldGuest && oldGuest !== account) pending.add(oldGuest);
  try {
    if (pending.size) localStorage.setItem(key, JSON.stringify([...pending]));
    localStorage.setItem('player_key', account);
  } catch { return; }

  const linked: string[] = [];
  for (const candidate of pending) {
    if (getToken() !== data.token) return;
    try {
      const result = await linkPlayerKey(candidate);
      if (result.success === true && (!result.player_key || result.player_key === account)) linked.push(candidate);
    } catch (err) {
      if ((err as { status?: number })?.status === 409) pending.delete(candidate);
    }
  }
  if (getToken() !== data.token) return;
  await migrateGuestDataToAccount(account, linked);
  if (getToken() !== data.token) return;
  for (const candidate of linked) pending.delete(candidate);
  try {
    if (pending.size) localStorage.setItem(key, JSON.stringify([...pending]));
    else localStorage.removeItem(key);
  } catch { /* 标记保留时下次重新确认，服务端绑定幂等。 */ }
}

export async function migrateGuestDataToAccount(account: string, guests: readonly string[] = []) {
  const token = getToken();
  return migrateGuestHistory(account, guests, async <T>(path: string, options: RequestInit) => {
    if (getToken() !== token) throw new Error('Session changed');
    return apiCall<T>(path, options);
  });
}

export async function logout(): Promise<void> {
  const token = getToken();
  const account = getPlayerKey();
  try {
    await fetch(getServerUrl() + '/api/logout', {
      method: 'POST', credentials: isPreview() ? 'omit' : 'include',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
      signal: AbortSignal.timeout(5000),
    });
  } catch { /* 断网时仍需清理本机登录态。 */ }
  if (getToken() !== token) return;
  clearAuth();
  try { localStorage.removeItem('player_key'); } catch { /* storage unavailable */ }
  if (token) forgetSyncedHistory(account);
}

export async function fetchMe(signal?: AbortSignal): Promise<MeResponse> {
  return apiCall<MeResponse>('/api/me', { method: 'GET', signal });
}

// ===== 修改个人信息 =====
export async function updateProfile(data: { nickname?: string }): Promise<UpdateProfileResponse> {
  const token = getToken();
  const result = await apiCall<UpdateProfileResponse>('/api/me', {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
  // 同步更新本地存储
  const user = getUser();
  if (user && getToken() === token && result.nickname !== undefined) {
    setUser({ ...user, nickname: result.nickname });
  }
  return result;
}

// ===== 游戏同步 =====
export async function linkPlayerKey(playerKey: string) {
  return apiCall<{ success: boolean; player_key?: string }>('/api/link-player-key', {
    method: 'POST',
    body: JSON.stringify({ player_key: playerKey }),
  });
}

// ===== 获取 player_key =====
// player_key cookie 是 HttpOnly，JS 无法读取，因此唯一来源是 localStorage
// （登录/注册/set_cookie 事件会写入 localStorage；不使用 document.cookie 兜底，防止读到过期的 socket cookie）
export function getPlayerKey(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem('player_key');
  } catch {
    return null;
  }
}
