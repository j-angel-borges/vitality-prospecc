'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/firebase/firebaseClient';
import {
  CrmUserProfile,
  getUserProfile,
  loginWithGoogle as serviceLoginWithGoogle,
  logoutUser as serviceLogoutUser,
  completeNewUserRegistration,
  handleRedirectAuth,
  updateUserWhatsAppNumber,
  getSuggestedWhatsAppForUser
} from '@/services/authService';

const LS_AUTH_PROFILE_CACHE = 'vitality_auth_profile_cache_v3';

export interface AuthContextType {
  currentUser: User | null;
  userProfile: CrmUserProfile | null;
  isAuthLoading: boolean;
  loginWithGoogle: (customAdvisorName?: string) => Promise<{ user: User; profile: CrmUserProfile }>;
  completeUsernameSetup: (chosenName: string) => Promise<CrmUserProfile | null>;
  updateMyWhatsAppNumber: (rawPhone: string) => Promise<{ whatsappNumber: string; whatsappDisplay: string }>;
  effectiveWhatsAppNumber: string;
  effectiveWhatsAppDisplay: string;
  logout: () => Promise<void>;
  isLoginModalOpen: boolean;
  loginModalReason: string;
  intendedDestination: string | null;
  openLoginModal: (reason?: string, redirectAfter?: string) => void;
  closeLoginModal: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Try to load cached user profile immediately for instant 0ms restoration
  const [userProfile, setUserProfile] = useState<CrmUserProfile | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const cached = localStorage.getItem(LS_AUTH_PROFILE_CACHE);
      return cached ? JSON.parse(cached) : null;
    } catch {
      return null;
    }
  });

  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    if (typeof window === 'undefined') return null;
    // If we have auth.currentUser already initialized, use it
    return auth.currentUser || null;
  });

  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(true);
  const [isLoginModalOpen, setIsLoginModalOpen] = useState<boolean>(false);
  const [loginModalReason, setLoginModalReason] = useState<string>('');
  const [intendedDestination, setIntendedDestination] = useState<string | null>(null);

  // Sync profile cache to localStorage
  const updateCachedProfile = useCallback((profile: CrmUserProfile | null) => {
    setUserProfile(profile);
    try {
      if (profile) {
        localStorage.setItem(LS_AUTH_PROFILE_CACHE, JSON.stringify(profile));
      } else {
        localStorage.removeItem(LS_AUTH_PROFILE_CACHE);
      }
    } catch (e) {}
  }, []);

  // Handle mobile redirect auth (for iOS Safari and Android Chrome redirect mode)
  useEffect(() => {
    handleRedirectAuth().then((res) => {
      if (res) {
        setCurrentUser(res.user);
        updateCachedProfile(res.profile);
      }
    });
  }, [updateCachedProfile]);

  // Global Auth State Listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      if (user) {
        try {
          const profile = await getUserProfile(user.uid, user.email);
          updateCachedProfile(profile);
        } catch (e) {
          console.warn('[AuthContext] Error getting user profile:', e);
        }
      } else {
        updateCachedProfile(null);
      }
      setIsAuthLoading(false);
    });

    return () => unsub();
  }, [updateCachedProfile]);

  const handleLogin = async (customAdvisorName?: string) => {
    setIsAuthLoading(true);
    try {
      const result = await serviceLoginWithGoogle(customAdvisorName);
      setCurrentUser(result.user);
      updateCachedProfile(result.profile);
      if (!result.profile.needsUsername) {
        setIsLoginModalOpen(false);
      }
      return result;
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleCompleteUsernameSetup = async (chosenName: string): Promise<CrmUserProfile | null> => {
    if (!currentUser || !currentUser.email) return null;
    const saved = await completeNewUserRegistration(
      currentUser.uid,
      currentUser.email,
      chosenName,
      currentUser.photoURL
    );
    updateCachedProfile(saved);
    setIsLoginModalOpen(false);
    return saved;
  };

  const suggestedWa = userProfile
    ? getSuggestedWhatsAppForUser(userProfile.email, userProfile.assignedRepName)
    : null;
  const effectiveWhatsAppNumber = userProfile?.whatsappNumber || suggestedWa?.normalized || '';
  const effectiveWhatsAppDisplay = userProfile?.whatsappDisplay || suggestedWa?.display || '';

  // Sincronizar automáticamente la configuración del operador hacia la extensión Chrome vitality-ws-dispatcher
  useEffect(() => {
    if (typeof window === 'undefined' || !userProfile) return;
    const syncToExtension = () => {
      try {
        window.postMessage(
          {
            type: 'VITALITY_SYNC_OPERATOR_CONFIG',
            payload: {
              uid: userProfile.uid,
              email: userProfile.email,
              displayName: userProfile.displayName || userProfile.assignedRepName || 'Operador Vitality',
              role: userProfile.role,
              expectedSenderPhone: effectiveWhatsAppNumber,
              expectedSenderDisplay: effectiveWhatsAppDisplay
            }
          },
          '*'
        );
      } catch (_) {}
    };
    syncToExtension();
    const timer = window.setInterval(syncToExtension, 12000);
    return () => window.clearInterval(timer);
  }, [userProfile, effectiveWhatsAppNumber, effectiveWhatsAppDisplay]);

  const handleUpdateMyWhatsAppNumber = async (rawPhone: string) => {
    if (!currentUser) {
      throw new Error('Debes iniciar sesión antes de vincular tu número de WhatsApp.');
    }
    const updated = await updateUserWhatsAppNumber(currentUser.uid, rawPhone);
    if (userProfile) {
      updateCachedProfile({
        ...userProfile,
        whatsappNumber: updated.whatsappNumber,
        whatsappDisplay: updated.whatsappDisplay
      });
    }
    try {
      window.postMessage(
        {
          type: 'VITALITY_SYNC_OPERATOR_CONFIG',
          payload: {
            uid: currentUser.uid,
            email: currentUser.email || '',
            displayName: userProfile?.displayName || currentUser.displayName || 'Operador Vitality',
            role: userProfile?.role || 'sales_rep',
            expectedSenderPhone: updated.whatsappNumber,
            expectedSenderDisplay: updated.whatsappDisplay
          }
        },
        '*'
      );
    } catch (_) {}
    return updated;
  };

  const handleLogout = async () => {
    setIsAuthLoading(true);
    try {
      await serviceLogoutUser();
      setCurrentUser(null);
      updateCachedProfile(null);
    } finally {
      setIsAuthLoading(false);
    }
  };

  const openLoginModal = (reason: string = '', redirectAfter?: string) => {
    setLoginModalReason(reason);
    if (redirectAfter) {
      setIntendedDestination(redirectAfter);
    }
    setIsLoginModalOpen(true);
  };

  const closeLoginModal = () => {
    setIsLoginModalOpen(false);
    setLoginModalReason('');
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        userProfile,
        isAuthLoading,
        loginWithGoogle: handleLogin,
        completeUsernameSetup: handleCompleteUsernameSetup,
        updateMyWhatsAppNumber: handleUpdateMyWhatsAppNumber,
        effectiveWhatsAppNumber,
        effectiveWhatsAppDisplay,
        logout: handleLogout,
        isLoginModalOpen,
        loginModalReason,
        intendedDestination,
        openLoginModal,
        closeLoginModal
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
