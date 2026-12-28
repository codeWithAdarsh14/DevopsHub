import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import {
  authApi,
  clearSessionState,
  getSessionGeneration,
  setAccessToken,
  setOnSessionExpired,
} from '../services/apiClient';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isInitializing, setIsInitializing] = useState(true);

  const clearAuth = useCallback(() => {
    clearSessionState();
    setUser(null);
  }, []);

  useEffect(() => {
    setOnSessionExpired(() => {
      setUser(null);
    });
    return () => setOnSessionExpired(null);
  }, []);

  // Restore session silently via HttpOnly refresh cookie on initial load.
  useEffect(() => {
    let isMounted = true;
    const startGen = getSessionGeneration();

    async function restoreSession() {
      try {
        const data = await authApi.refresh();
        if (!isMounted || startGen !== getSessionGeneration()) return;
        setUser(data?.user ?? null);
      } catch {
        if (!isMounted || startGen !== getSessionGeneration()) return;
        setUser(null);
      } finally {
        if (isMounted) {
          setIsInitializing(false);
        }
      }
    }

    restoreSession();

    return () => {
      isMounted = false;
    };
  }, []);

  const login = useCallback(async ({ email, password }) => {
    const startGen = getSessionGeneration();
    const res = await authApi.login({ email, password });
    if (startGen === getSessionGeneration()) {
      setAccessToken(res?.data?.accessToken);
      setUser(res?.data?.user ?? null);
    }
    return res?.data?.user ?? null;
  }, []);

  const register = useCallback(async ({ name, email, password }) => {
    const startGen = getSessionGeneration();
    const res = await authApi.register({ name, email, password });
    if (startGen === getSessionGeneration()) {
      setAccessToken(res?.data?.accessToken);
      setUser(res?.data?.user ?? null);
    }
    return res?.data?.user ?? null;
  }, []);

  const logout = useCallback(async () => {
    // Bump generation immediately so any in-flight refresh cannot restore the session.
    clearSessionState();
    setUser(null);
    try {
      await authApi.logout();
    } catch {
      // Best-effort server logout; client session is already cleared.
    }
  }, []);

  const updateUser = useCallback((nextUser) => {
    if (nextUser) {
      setUser(nextUser);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: Boolean(user),
        isInitializing,
        login,
        register,
        logout,
        clearAuth,
        updateUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
