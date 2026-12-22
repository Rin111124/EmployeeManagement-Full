export interface ValidationDetail {
    field?: string;
    message: string;
}

interface ErrorPayload {
    message?: string;
    details?: ValidationDetail[] | Record<string, string>;
}

export interface ApiError extends Error {
    details?: ErrorPayload['details'];
    status?: number;
    response?: ErrorPayload & { data?: ErrorPayload; status?: number; statusText?: string };
    data?: ErrorPayload;
}

export function asApiError(cause: unknown): ApiError {
    if (cause instanceof Error) return cause;
    if (cause && typeof cause === 'object') return Object.assign(new Error(), cause);
    return new Error(typeof cause === 'string' ? cause : '');
}
