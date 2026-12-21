import React, { useState, useEffect, ReactNode } from 'react';
import api from '../lib/api';
import { asApiError } from '../lib/apiError';

import { AuthContext, type User, type RegisterData } from './auth';

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const [user, setUser] = useState<User | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const loadUser = async () => {
        const response = await api.apiGet('/auth/me');
        return response?.data || null;
    };

    useEffect(() => {
        const initAuth = async () => {
            try {
                const currentUser = await loadUser();
                if (currentUser) {
                    setUser(currentUser);
                } else {
                    setUser(null);
                }
            } catch {
                setUser(null);
            } finally {
                setIsLoading(false);
            }
        };

        initAuth();
    }, []);

    const login = async (username: string, password: string) => {
        setError(null);
        setIsLoading(true);
        try {
            const response = await api.apiPost('/auth/login', { username, password });
            const data = response?.data;

            if (data?.require_2fa) {
                return data;
            }

            if (data?.user) {
                setUser(data.user);
            }
            return data;
        } catch (cause) {
            const err = asApiError(cause);
            const errorMsg = err?.message || err?.response?.message || 'Login failed';
            setError(errorMsg);
            throw err;
        } finally {
            setIsLoading(false);
        }
    };

    const verify2FA = async (tempToken: string, code: string) => {
        setError(null);
        setIsLoading(true);
        try {
            const cleanCode = code.trim();
            const isRecovery = /^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/.test(cleanCode);
            const payload = isRecovery
                ? { temp_token: tempToken, recovery_code: cleanCode }
                : { temp_token: tempToken, token: cleanCode };

            const response = await api.apiPost('/auth/2fa/verify', payload);
            const data = response?.data;

            if (data?.user) {
                setUser(data.user);
            }
            return data;
        } catch (cause) {
            const err = asApiError(cause);
            const errorMsg = err?.message || err?.response?.message || '2FA verification failed';
            setError(errorMsg);
            throw err;
        } finally {
            setIsLoading(false);
        }
    };

    const register = async (payload: RegisterData) => {
        setError(null);
        setIsLoading(true);
        try {
            const response = await api.apiPost('/auth/register', payload);
            const data = response?.data;

            if (data?.user) {
                setUser(data.user);
            }
        } catch (cause) {
            const err = asApiError(cause);
            const errorMsg = err?.message || err?.response?.message || 'Registration failed';
            setError(errorMsg);
            throw err;
        } finally {
            setIsLoading(false);
        }
    };

    const refreshAccessToken = async () => {
        try {
            const response = await api.apiPost('/auth/refresh', {});
            const data = response?.data;

            if (data?.user) {
                setUser(data.user);
            }
        } catch {
            setUser(null);
        }
    };

    const refreshUser = async () => {
        try {
            const currentUser = await loadUser();
            if (currentUser) {
                setUser(currentUser);
            }
        } catch {
            // Keep existing auth state if the profile refresh fails.
        }
    };

    const logout = async () => {
        try {
            await api.apiPost('/auth/logout', {});
        } catch {
            // Ignore logout errors, we'll clear locally anyway.
        }

        setUser(null);
        setError(null);
    };

    return (
        <AuthContext.Provider
            value={{
                user,
                isLoading,
                isAuthenticated: !!user,
                login,
                verify2FA,
                register,
                logout,
                refreshAccessToken,
                refreshUser,
                error,
            }}
        >
            {children}
        </AuthContext.Provider>
    );
};
