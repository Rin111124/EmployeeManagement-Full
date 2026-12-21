import { createContext, useContext } from 'react';

export interface User {
    _id: string;
    username: string;
    employee_id: string | { _id: string; avatar?: string };
    roles: string[];
    is_active: boolean;
    created_at: string;
    two_factor_enabled?: boolean;
    require_2fa_setup?: boolean;
}

interface LoginResult {
    user?: User;
    require_2fa?: boolean;
    temp_token?: string;
}

export interface AuthContextType {
    user: User | null;
    isLoading: boolean;
    isAuthenticated: boolean;
    login: (username: string, password: string) => Promise<LoginResult>;
    verify2FA: (tempToken: string, code: string) => Promise<LoginResult>;
    register: (data: RegisterData) => Promise<void>;
    logout: () => Promise<void>;
    refreshAccessToken: () => Promise<void>;
    refreshUser: () => Promise<void>;
    error: string | null;
}

export interface RegisterData {
    username: string;
    password: string;
    employee_id: string;
    roles: string[];
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
};
