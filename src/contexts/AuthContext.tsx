import React, { createContext, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import {
  auth,
  completeRedirectSignIn,
  formatAuthError,
  signInWithGoogle,
  signInEmail,
  signUpEmail,
  logout,
} from '../firebase';

interface AuthContextType {
  user: User | null;
  loading: boolean;
  authError: string | null;
  signIn: () => Promise<void>;
  signInGuest: () => void;
  signInWithEmail: (email: string, pass: string) => Promise<void>;
  signUpWithEmail: (email: string, pass: string) => Promise<void>;
  signOut: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    if (!auth) {
      setLoading(false);
      return;
    }

    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    const init = async () => {
      try {
        const redirectUser = await completeRedirectSignIn();
        if (cancelled) return;

        if (redirectUser) {
          setUser(redirectUser);
        }
      } catch (error) {
        if (!cancelled) {
          setAuthError(formatAuthError(error));
        }
      }

      if (cancelled) return;

      unsubscribe = onAuthStateChanged(auth, (currentUser) => {
        setUser(currentUser);
        setLoading(false);
      });
    };

    void init();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  const signIn = async () => {
    setAuthError(null);
    try {
      const result = await signInWithGoogle();
      if (result) {
        setUser(result as unknown as User);
        setLoading(false);
      }
    } catch (error) {
      const message = formatAuthError(error);
      setAuthError(message);
      throw error;
    }
  };

  const signInGuest = () => {
    setAuthError(null);
    setUser({
      uid: 'mock_user_123',
      displayName: 'Nexus Scholar',
      email: 'scholar@nexus.edu',
      photoURL: 'https://api.dicebear.com/7.x/avataaars/svg?seed=Nexus',
    } as unknown as User);
    setLoading(false);
  };

  const signInWithEmail = async (email: string, pass: string) => {
    setAuthError(null);
    try {
      const result = await signInEmail(email, pass);
      if (result) {
        setUser(result as unknown as User);
        setLoading(false);
      }
    } catch (error) {
      const message = formatAuthError(error);
      setAuthError(message);
      throw error;
    }
  };

  const signUpWithEmail = async (email: string, pass: string) => {
    setAuthError(null);
    try {
      const result = await signUpEmail(email, pass);
      if (result) {
        setUser(result as unknown as User);
        setLoading(false);
      }
    } catch (error) {
      const message = formatAuthError(error);
      setAuthError(message);
      throw error;
    }
  };

  const signOut = async () => {
    await logout();
    setUser(null);
    setAuthError(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authError,
        signIn,
        signInGuest,
        signInWithEmail,
        signUpWithEmail,
        signOut,
        clearAuthError: () => setAuthError(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
