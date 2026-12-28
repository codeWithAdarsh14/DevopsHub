import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { io } from 'socket.io-client';
import { getAccessToken, SOCKET_BASE_URL } from '../services/apiClient';
import { useAuth } from './AuthContext';

const SocketContext = createContext(null);

export function SocketProvider({ children }) {
  const { isAuthenticated, user } = useAuth();
  const socketRef = useRef(null);
  const [connected, setConnected] = useState(false);
  const [lastRevokedProjectId, setLastRevokedProjectId] = useState(null);

  useEffect(() => {
    if (!isAuthenticated || !user?.id) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      setConnected(false);
      return undefined;
    }

    const token = getAccessToken();
    if (!token) {
      return undefined;
    }

    const socket = io(SOCKET_BASE_URL, {
      auth: (cb) => cb({ token: getAccessToken() }),
      transports: ['websocket', 'polling'],
      withCredentials: true,
      reconnectionAttempts: 5,
      reconnectionDelay: 1500,
    });

    socketRef.current = socket;

    const handleConnect = () => setConnected(true);
    const handleDisconnect = () => setConnected(false);
    const handleAccessRevoked = (payload) => {
      if (payload?.projectId) {
        setLastRevokedProjectId(payload.projectId);
      }
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('project:access-revoked', handleAccessRevoked);

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('project:access-revoked', handleAccessRevoked);
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
      setConnected(false);
    };
  }, [isAuthenticated, user?.id]);

  const joinProject = useCallback((projectId) => {
    const socket = socketRef.current;
    if (!socket || !projectId) return;
    socket.emit('project:join', { projectId }, () => {});
  }, []);

  const leaveProject = useCallback((projectId) => {
    const socket = socketRef.current;
    if (!socket || !projectId) return;
    socket.emit('project:leave', { projectId }, () => {});
  }, []);

  const subscribe = useCallback((eventName, handler) => {
    const socket = socketRef.current;
    if (!socket || !eventName || typeof handler !== 'function') {
      return () => {};
    }
    socket.on(eventName, handler);
    return () => {
      socket.off(eventName, handler);
    };
  }, []);

  const clearRevokedProject = useCallback(() => {
    setLastRevokedProjectId(null);
  }, []);

  return (
    <SocketContext.Provider
      value={{
        connected,
        lastRevokedProjectId,
        clearRevokedProject,
        joinProject,
        leaveProject,
        subscribe,
      }}
    >
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket() {
  const ctx = useContext(SocketContext);
  if (!ctx) {
    throw new Error('useSocket must be used inside SocketProvider');
  }
  return ctx;
}
