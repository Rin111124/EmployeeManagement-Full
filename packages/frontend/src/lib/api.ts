import type { ApiError, ValidationDetail } from './apiError';
const rawBase =
    (import.meta.env.VITE_API_BASE as string) ||
    (import.meta.env.VITE_API_URL as string) ||
    'http://localhost:5000/api/v1';

export const API_BASE = rawBase.endsWith('/api/v1')
    ? rawBase
    : rawBase.replace(/\/+$/, '') + '/api/v1';

let refreshPromise: Promise<boolean> | null = null;
let lastRefreshFailedAt = 0;

async function request(path: string, opts: RequestInit = {}) {
    const url = `${API_BASE}${path}`;

    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...((opts.headers as Record<string, string>) || {}),
    };

    const init: RequestInit = {
        cache: 'no-store',
        credentials: 'include',
        ...opts,
        headers,
    };

    if (init.body instanceof FormData) {
        delete headers['Content-Type'];
    } else if (init.body && typeof init.body !== 'string') {
        init.body = JSON.stringify(init.body);
    }

    let res = await fetch(url, init);

    if (res.status === 401 && path !== '/auth/refresh' && path !== '/auth/login') {
        const refreshed = await tryRefreshToken();
        if (refreshed) {
            res = await fetch(url, { ...init, headers });
        }
    }

    const text = await res.text();
    let data = null;
    if (text) {
        try {
            data = JSON.parse(text);
        } catch {
            data = text;
        }
    }

    if (!res.ok) {
        const payload = typeof data === 'object' && data !== null ? data : { message: data };
        let message = payload.message || (typeof data === 'string' && data) || res.statusText || 'Request failed';
        if (Array.isArray(payload.details) && payload.details.length > 0) {
            const detailStr = payload.details
                .map((d: ValidationDetail) => (d.message ? `${d.field ? d.field + ': ' : ''}${d.message}` : String(d)))
                .join(', ');
            message = `${message}: ${detailStr}`;
        }
        const err: ApiError = new Error(message);
        err.response = {
            ...payload,
            data: payload,
            details: payload.details,
            status: res.status,
            statusText: res.statusText,
        };
        err.data = payload;
        err.details = payload.details;
        err.status = res.status;
        throw err;
    }

    return data;
}

async function tryRefreshToken(): Promise<boolean> {
    if (Date.now() - lastRefreshFailedAt < 5000) return false;
    if (refreshPromise) return refreshPromise;

    refreshPromise = (async () => {
        try {
            const res = await fetch(`${API_BASE}/auth/refresh`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({}),
            });

            if (!res.ok) {
                lastRefreshFailedAt = Date.now();
                return false;
            }
            return true;
        } catch {
            lastRefreshFailedAt = Date.now();
            return false;
        } finally {
            refreshPromise = null;
        }
    })();

    return refreshPromise;
}

export function apiGet(path: string) { return request(path, { method: 'GET' }); }
export function apiPost(path: string, body: unknown) { return request(path, { method: 'POST', body: body as BodyInit }); }
export function apiPut(path: string, body: unknown) { return request(path, { method: 'PUT', body: body as BodyInit }); }
export function apiPatch(path: string, body: unknown) { return request(path, { method: 'PATCH', body: body as BodyInit }); }
export function apiDelete(path: string) { return request(path, { method: 'DELETE' }); }

export default { API_BASE, apiGet, apiPost, apiPut, apiPatch, apiDelete };
