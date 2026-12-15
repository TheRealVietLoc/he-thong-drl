import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import { getAuth } from 'firebase/auth';
import appletConfig from '../../firebase-applet-config.json';

/**
 * Đọc toàn bộ khóa cấu hình qua biến môi trường (VITE_FIREBASE_*),
 * tự động fallback sang firebase-applet-config.json trong môi trường AI Studio.
 */
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || appletConfig.apiKey,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || appletConfig.authDomain,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || appletConfig.projectId,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || appletConfig.storageBucket,
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || appletConfig.messagingSenderId,
  appId: import.meta.env.VITE_FIREBASE_APP_ID || appletConfig.appId,
};

export const app = initializeApp(firebaseConfig);

/**
 * Khởi tạo Firebase App Check với ReCaptchaV3Provider có điều kiện:
 * Chỉ tự động kích hoạt khi biến môi trường VITE_RECAPTCHA_V3_SITE_KEY có giá trị
 * (để dễ dàng bật ở Giai đoạn 3 sau khi Publish mà không vướng khi đang phát triển).
 */
const recaptchaSiteKey = (import.meta.env.VITE_RECAPTCHA_V3_SITE_KEY || '').trim();
if (recaptchaSiteKey && typeof window !== 'undefined') {
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (err) {
    console.warn('Không thể khởi tạo Firebase App Check:', err);
  }
}

export const auth = getAuth(app);
// Dữ liệu (Firestore cũ) nay nằm trên PostgreSQL của VPS: xem src/lib/vpsDb.ts và server/.

/**
 * Cấu trúc chuẩn hóa lỗi truy cập dữ liệu phục vụ chẩn đoán phân quyền Security Rules
 */
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error('LỖI !');
}

