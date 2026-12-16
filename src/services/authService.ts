import { auth, db } from '@/firebase/firebaseClient';
import {
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User
} from 'firebase/auth';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';

export type UserRole = 'ultra_admin' | 'superadmin' | 'sales_rep';

export interface CrmUserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  assignedRepName?: string; // 'Jose Angel' | 'Ricfel'
  assignedTabs?: string[];
  whatsappNumber?: string; // Número principal normalizado ej. '51942575425'
  whatsappDisplay?: string; // Formato visual ej. '+51 942 575 425'
  lastLogin?: any;
  needsUsername?: boolean;
}

export const VITALITY_GOOGLE_TOKEN_EVENT = 'vitality_google_token_updated';

/**
 * Normaliza un número de WhatsApp ingresado por el usuario en su sesión
 * (acepta 9 dígitos Perú, 519XXXXXXXX o números internacionales de 10-15 dígitos).
 */
export function normalizeSessionWhatsAppPhone(raw?: string | null): {
  valid: boolean;
  normalized: string;
  display: string;
  digits: string;
} {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) {
    return { valid: false, normalized: '', display: '', digits: '' };
  }
  if (digits.length === 9 && digits.startsWith('9')) {
    return {
      valid: true,
      normalized: `51${digits}`,
      display: `+51 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`,
      digits
    };
  }
  if (digits.length === 11 && digits.startsWith('519')) {
    const local = digits.slice(2);
    return {
      valid: true,
      normalized: digits,
      display: `+51 ${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`,
      digits: local
    };
  }
  if (digits.length >= 10 && digits.length <= 15) {
    return {
      valid: true,
      normalized: digits,
      display: `+${digits}`,
      digits: digits.slice(-9)
    };
  }
  return { valid: false, normalized: digits, display: raw?.trim() || digits, digits };
}

/**
 * Sugerencia inicial editable de WhatsApp para asesores conocidos si aún no guardaron uno
 */
export function getSuggestedWhatsAppForUser(
  email?: string | null,
  assignedRepName?: string | null
): { normalized: string; display: string } | null {
  const e = String(email || '').toLowerCase();
  const r = String(assignedRepName || '').toLowerCase();
  if (e === 'mipropiadinastia@gmail.com' || e.includes('jangelborges') || r.includes('jangel') || r.includes('jose angel')) {
    return { normalized: '51942575425', display: '+51 942 575 425' };
  }
  if (e.includes('r.olaizola') || e.includes('ricfel') || r === 'ric' || r.includes('ricfel')) {
    return { normalized: '51956300051', display: '+51 956 300 051' };
  }
  if (e.includes('marcelapariacano') || r.includes('marce')) {
    return { normalized: '51941866722', display: '+51 941 866 722' };
  }
  if (e.includes('samiborgess') || r.includes('sami')) {
    return { normalized: '51978302007', display: '+51 978 302 007' };
  }
  return null;
}

// Lista de correos con permisos SuperAdmin directos (Dueño / Cuenta Proyecto)
const SUPERADMIN_EMAILS = [
  'mipropiadinastia@gmail.com',
  'r.olaizola@gmail.com'
];

export const LS_GOOGLE_ACCESS_TOKEN = 'vitality_google_access_token_v2';

/**
 * Crea una nueva instancia de GoogleAuthProvider con scopes explícitos de Contactos (lectura/escritura) y Calendario
 */
export function createGoogleProvider(options?: { loginHint?: string; forceConsent?: boolean }): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  // Scope completo de Google People API para lectura, creación y etiquetado de contactos
  provider.addScope('https://www.googleapis.com/auth/contacts');
  // Scope estándar de Google Calendar para sincronización y creación de eventos
  provider.addScope('https://www.googleapis.com/auth/calendar.events');
  provider.addScope('https://www.googleapis.com/auth/calendar.readonly');
  provider.addScope('https://www.googleapis.com/auth/userinfo.profile');
  provider.addScope('https://www.googleapis.com/auth/userinfo.email');

  const customParams: Record<string, string> = {
    access_type: 'offline'
  };

  if (options?.loginHint) {
    customParams.login_hint = options.loginHint;
    if (options.forceConsent) {
      customParams.prompt = 'consent';
    }
  } else {
    customParams.prompt = options?.forceConsent === false ? 'select_account' : 'consent select_account';
  }

  provider.setCustomParameters(customParams);
  return provider;
}

export const googleProvider = createGoogleProvider();

export const getStoredAccessToken = (): string | null => {
  try {
    return localStorage.getItem(LS_GOOGLE_ACCESS_TOKEN);
  } catch {
    return null;
  }
};

export const setStoredAccessToken = (token: string | null) => {
  try {
    if (token) {
      localStorage.setItem(LS_GOOGLE_ACCESS_TOKEN, token);
    } else {
      localStorage.removeItem(LS_GOOGLE_ACCESS_TOKEN);
    }
  } catch {}
};

/**
 * Iniciar sesión con Google OAuth solicitando permisos de Contactos y Calendario
 */
export async function loginWithGoogle(customAdvisorName?: string): Promise<{ user: User; profile: CrmUserProfile; accessToken?: string }> {
  // Siempre crear un provider fresco con prompt consent
  const provider = createGoogleProvider();
  let result;
  try {
    result = await signInWithPopup(auth, provider);
  } catch (popupErr: any) {
    console.warn('[Auth] signInWithPopup advertencia:', popupErr?.code, popupErr?.message);
    if (
      popupErr?.code === 'auth/popup-blocked' ||
      popupErr?.code === 'auth/popup-closed-by-user' ||
      popupErr?.code === 'auth/cancelled-popup-request'
    ) {
      try {
        const { signInWithRedirect } = await import('firebase/auth');
        await signInWithRedirect(auth, provider);
        return new Promise(() => {}); // Espera el flujo de redirección móvil
      } catch (redirectErr) {
        throw popupErr;
      }
    }
    throw popupErr;
  }
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken;

  console.log('[Auth] Google Login exitoso. Access token presente:', !!accessToken);

  if (accessToken) {
    setStoredAccessToken(accessToken);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(VITALITY_GOOGLE_TOKEN_EVENT));
    }
  }

  const user = result.user;
  const userDocRef = doc(db, 'crm_users', user.uid);
  const snap = await getDoc(userDocRef);

  let profile: CrmUserProfile;

  const emailLower = (user.email || '').toLowerCase();
  const isUltraAdmin = emailLower === 'mipropiadinastia@gmail.com';
  const isJoseAngel = emailLower.includes('jangelborges') || (customAdvisorName ? /jangel|jose|angel/i.test(customAdvisorName) : false);
  const isRicfel = emailLower.includes('r.olaizola') || emailLower.includes('ricfel') || (customAdvisorName ? /ricfel|ric\b/i.test(customAdvisorName) : false);
  const isSami = emailLower.includes('samiborgess') || (customAdvisorName ? /\bsami\b/i.test(customAdvisorName) : false);
  const isMarce = emailLower.includes('marcelapariacano') || (customAdvisorName ? /\bmarce\b/i.test(customAdvisorName) : false);

  const cleanCustom = (customAdvisorName || '').trim();
  let assignedRole: UserRole = 'sales_rep';
  let assignedRep = 'Jangel';

  if (isUltraAdmin) {
    assignedRole = 'ultra_admin';
    assignedRep = 'ALL';
  } else if (isRicfel) {
    assignedRole = 'superadmin';
    assignedRep = 'Ric';
  } else if (isJoseAngel) {
    assignedRole = 'sales_rep';
    assignedRep = 'Jangel';
  } else if (isSami) {
    assignedRole = 'sales_rep';
    assignedRep = 'Sami';
  } else if (isMarce) {
    assignedRole = 'sales_rep';
    assignedRep = 'Marce';
  } else {
    assignedRole = 'sales_rep';
    assignedRep = cleanCustom || user.displayName || 'Asesor Comercial';
  }

  if (snap.exists()) {
    profile = snap.data() as CrmUserProfile;
    let needsUpdate = false;
    const updates: Partial<CrmUserProfile> = {};

    if (profile.role !== assignedRole) {
      profile.role = assignedRole;
      updates.role = assignedRole;
      needsUpdate = true;
    }
    if (cleanCustom && profile.displayName !== cleanCustom) {
      profile.displayName = cleanCustom;
      updates.displayName = cleanCustom;
      needsUpdate = true;
    } else if (isJoseAngel && profile.displayName !== 'Jangel') {
      profile.displayName = 'Jangel';
      updates.displayName = 'Jangel';
      needsUpdate = true;
    } else if (isRicfel && profile.displayName !== 'Ric') {
      profile.displayName = 'Ric';
      updates.displayName = 'Ric';
      needsUpdate = true;
    }

    if (profile.assignedRepName !== assignedRep) {
      profile.assignedRepName = assignedRep;
      updates.assignedRepName = assignedRep;
      needsUpdate = true;
    }

    if (needsUpdate) {
      await setDoc(userDocRef, { ...updates, updatedAt: serverTimestamp() }, { merge: true });
    }
  } else {
    // Si es un correo nuevo sin nombre elegido y no es un admin predefinido,
    // no guardar "Asesor Vitality" en Firestore: pedirle que elija su nombre primero.
    if (!isUltraAdmin && !isJoseAngel && !isRicfel && !cleanCustom) {
      profile = {
        uid: user.uid,
        email: user.email || '',
        displayName: '',
        photoURL: user.photoURL || undefined,
        role: assignedRole,
        assignedRepName: '',
        needsUsername: true
      };
      return { user, profile, accessToken };
    }

    // Crear perfil inicial con nombre real elegido o admin predefinido
    profile = {
      uid: user.uid,
      email: user.email || '',
      displayName: cleanCustom
        ? cleanCustom
        : (isUltraAdmin
          ? 'Ultra Admin (Dinastía)'
          : (isJoseAngel ? 'Jangel' : 'Ric')),
      photoURL: user.photoURL || undefined,
      role: assignedRole,
      assignedRepName: cleanCustom || assignedRep,
      lastLogin: serverTimestamp()
    };
    if (user.email) {
      await setDoc(userDocRef, profile, { merge: true });
    }
  }

  return { user, profile, accessToken };
}

/**
 * Procesa el retorno de autenticación por redirección (Android e iOS Safari)
 */
export async function handleRedirectAuth(): Promise<{ user: User; profile: CrmUserProfile } | null> {
  try {
    const { getRedirectResult } = await import('firebase/auth');
    const result = await getRedirectResult(auth);
    if (result) {
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (credential?.accessToken) {
        setStoredAccessToken(credential.accessToken);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event(VITALITY_GOOGLE_TOKEN_EVENT));
        }
      }
      const profile = await getUserProfile(result.user.uid, result.user.email);
      if (profile) {
        return { user: result.user, profile };
      }
    }
  } catch (err) {
    console.warn('[Auth] handleRedirectAuth note:', err);
  }
  return null;
}

/**
 * Renueva el token OAuth de Google reutilizando la cuenta ya autenticada en la app
 * (sin volver a pedir selector de cuenta ni consentimiento innecesario).
 */
export async function refreshGoogleAccessToken(forceConsent = false): Promise<string | null> {
  const loginHint = auth.currentUser?.email || undefined;
  const provider = createGoogleProvider({ loginHint, forceConsent });
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken || null;

  if (accessToken) {
    setStoredAccessToken(accessToken);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(VITALITY_GOOGLE_TOKEN_EVENT));
    }
  }

  return accessToken;
}

/**
 * Guarda el número principal de WhatsApp Web vinculado a la sesión de este usuario en Firestore
 */
export async function updateUserWhatsAppNumber(
  uid: string,
  rawPhone: string
): Promise<{ whatsappNumber: string; whatsappDisplay: string }> {
  const parsed = normalizeSessionWhatsAppPhone(rawPhone);
  if (!parsed.valid) {
    throw new Error('Ingresa un número de WhatsApp válido (ej. 942 575 425 o +51 942 575 425).');
  }
  const userDocRef = doc(db, 'crm_users', uid);
  await setDoc(
    userDocRef,
    {
      whatsappNumber: parsed.normalized,
      whatsappDisplay: parsed.display,
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );
  return {
    whatsappNumber: parsed.normalized,
    whatsappDisplay: parsed.display
  };
}

/**
 * Cerrar sesión y purgar tokens de caché
 */
export async function logoutUser(): Promise<void> {
  setStoredAccessToken(null);
  try {
    localStorage.removeItem('vitality_google_access_token_v1');
    localStorage.removeItem('vitality_google_access_token_v2');
  } catch {}
  await signOut(auth);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(VITALITY_GOOGLE_TOKEN_EVENT));
  }
}

/**
 * Obtener perfil de usuario desde Firestore
 */
export async function getUserProfile(uid: string, email?: string | null): Promise<CrmUserProfile | null> {
  try {
    const userDocRef = doc(db, 'crm_users', uid);
    const snap = await getDoc(userDocRef);
    if (snap.exists()) {
      const profile = snap.data() as CrmUserProfile;
      const emailLower = (profile.email || email || '').toLowerCase();
      if (emailLower === 'mipropiadinastia@gmail.com') {
        profile.role = 'ultra_admin';
        profile.assignedRepName = 'ALL';
      } else if (emailLower.includes('r.olaizola') || emailLower.includes('ricfel')) {
        profile.role = 'superadmin';
        profile.assignedRepName = 'Ric';
      } else if (emailLower.includes('jangelborges')) {
        profile.role = 'sales_rep';
        profile.assignedRepName = 'Jangel';
      } else if (emailLower.includes('samiborgess')) {
        profile.role = 'sales_rep';
        profile.assignedRepName = 'Sami';
      } else if (emailLower.includes('marcelapariacano')) {
        profile.role = 'sales_rep';
        profile.assignedRepName = 'Marce';
      }
      return profile;
    }

    const emailLower = (email || '').toLowerCase();
    // Si no hay correo electrónico (sesión anónima / sin registro de correo), no registrar usuario en crm_users
    if (!emailLower) {
      return null;
    }

    const isUltraAdmin = emailLower === 'mipropiadinastia@gmail.com';
    const isJoseAngel = emailLower.includes('jangelborges');
    const isRicfel = emailLower.includes('r.olaizola') || emailLower.includes('ricfel');
    const isSami = emailLower.includes('samiborgess');
    const isMarce = emailLower.includes('marcelapariacano');

    // Si es un correo nuevo no registrado en crm_users y no es admin/asesor predefinido,
    // devolver estado pendiente para que elija su nombre de usuario antes de registrarlo
    if (!isUltraAdmin && !isJoseAngel && !isRicfel && !isSami && !isMarce) {
      return {
        uid,
        email: email || '',
        displayName: '',
        role: 'sales_rep',
        assignedRepName: '',
        needsUsername: true
      };
    }

    const assignedRole: UserRole = isUltraAdmin ? 'ultra_admin' : (isRicfel ? 'superadmin' : 'sales_rep');
    const assignedRep = isUltraAdmin ? 'ALL' : (isRicfel ? 'Ric' : (isJoseAngel ? 'Jangel' : (isSami ? 'Sami' : 'Marce')));

    const defaultProfile: CrmUserProfile = {
      uid,
      email: email || '',
      displayName: isUltraAdmin
        ? 'Ultra Admin (Dinastía)'
        : (isRicfel ? 'Ric' : (isJoseAngel ? 'Jangel' : (isSami ? 'Sami' : 'Marce'))),
      role: assignedRole,
      assignedRepName: assignedRep,
      lastLogin: serverTimestamp()
    };

    await setDoc(userDocRef, defaultProfile, { merge: true });
    return defaultProfile;
  } catch (e) {
    console.warn('Error obteniendo perfil de usuario:', e);
    return null;
  }
}

/**
 * Elimina un usuario de la colección crm_users en Firestore
 */
export async function deleteCrmUser(uid: string): Promise<void> {
  const { deleteDoc } = await import('firebase/firestore');
  const userDocRef = doc(db, 'crm_users', uid);
  await deleteDoc(userDocRef);
}

/**
 * Actualiza el perfil de un usuario en Firestore
 */
export async function updateUserProfile(uid: string, updates: Partial<CrmUserProfile>): Promise<void> {
  const userDocRef = doc(db, 'crm_users', uid);
  await setDoc(userDocRef, { ...updates, updatedAt: serverTimestamp() }, { merge: true });
}

/**
 * Completa el registro de un usuario nuevo que inició sesión con correo y eligió su nombre
 */
export async function completeNewUserRegistration(
  uid: string,
  email: string,
  chosenName: string,
  photoURL?: string | null
): Promise<CrmUserProfile> {
  const cleanName = chosenName.trim();
  if (!cleanName) {
    throw new Error('Debes ingresar un nombre de usuario válido.');
  }
  const profile: CrmUserProfile = {
    uid,
    email,
    displayName: cleanName,
    photoURL: photoURL || undefined,
    role: 'sales_rep',
    assignedRepName: cleanName,
    lastLogin: serverTimestamp()
  };
  const userDocRef = doc(db, 'crm_users', uid);
  await setDoc(userDocRef, profile, { merge: true });
  return profile;
}

/**
 * Obtiene la lista completa de usuarios registrados en el CRM (únicamente con correo y nombre válido)
 */
export async function getAllCrmUsers(): Promise<CrmUserProfile[]> {
  try {
    const { collection, getDocs } = await import('firebase/firestore');
    const colRef = collection(db, 'crm_users');
    const snap = await getDocs(colRef);
    return snap.docs
      .map(d => d.data() as CrmUserProfile)
      .filter(u => Boolean(u.email && u.email.trim() && u.displayName && u.displayName.trim()));
  } catch (e) {
    console.warn('Error leyendo crm_users:', e);
    return [];
  }
}
