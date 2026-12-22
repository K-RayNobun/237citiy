import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchMe,
  logout as apiLogout,
  requestOtp,
  verifyOtp,
  type OtpRequestResult,
  type PublicUser,
} from '../services/authService';

/**
 * Session citoyen — Évolution 4.
 * Un seul état React alimenté par /api/v1/me (cookie HttpOnly).
 * login() = demande d'OTP ; verify() = vérification + session.
 */

export interface UseSession {
  user: PublicUser | null;
  loading: boolean;
  login: (phone: string) => Promise<OtpRequestResult>;
  verify: (phone: string, code: string) => Promise<PublicUser>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  setUser: (u: PublicUser | null) => void;
}

export function useSession(): UseSession {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    (async () => {
      const me = await fetchMe();
      if (mounted.current) {
        setUser(me);
        setLoading(false);
      }
    })();
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    const me = await fetchMe();
    setUser(me);
  }, []);

  const login = useCallback(async (phone: string) => {
    return requestOtp(phone);
  }, []);

  const verify = useCallback(async (phone: string, code: string) => {
    const { user: u } = await verifyOtp(phone, code);
    setUser(u);
    return u;
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiLogout();
    } finally {
      setUser(null);
    }
  }, []);

  return { user, loading, login, verify, logout, refresh, setUser };
}
