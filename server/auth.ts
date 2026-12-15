import type { Request } from 'express';
import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getDocument, type Queryable } from './db.js';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code: string = 'error'
  ) {
    super(message);
  }
}

export interface ServiceAccountJson {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export function readServiceAccount(): ServiceAccountJson | null {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_KEY || '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    const projectId = parsed.project_id || parsed.projectId;
    const clientEmail = parsed.client_email || parsed.clientEmail;
    const privateKey = (parsed.private_key || parsed.privateKey || '').replace(/\\n/g, '\n');
    if (!projectId || !clientEmail || !privateKey) return null;
    return { projectId, clientEmail, privateKey };
  } catch {
    console.error('[auth] FIREBASE_SERVICE_ACCOUNT_KEY không phải JSON hợp lệ.');
    return null;
  }
}

let firebaseApp: App | null = null;

function getFirebaseApp(): App {
  if (firebaseApp) return firebaseApp;
  if (getApps().length) {
    firebaseApp = getApps()[0];
    return firebaseApp;
  }
  const sa = readServiceAccount();
  const projectId =
    sa?.projectId || process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID;
  if (!projectId) {
    throw new Error('Thiếu FIREBASE_PROJECT_ID (hoặc FIREBASE_SERVICE_ACCOUNT_KEY) trên máy chủ.');
  }
  firebaseApp = sa
    ? initializeApp({ credential: cert(sa), projectId })
    : initializeApp({ projectId });
  return firebaseApp;
}

export function firebaseAuth(): Auth {
  return getAuth(getFirebaseApp());
}

/** Quản lý tài khoản Firebase Auth (tạo/sửa user) bắt buộc phải có Service Account. */
export function requireAdminAuth(): Auth {
  if (!readServiceAccount()) {
    throw new HttpError(500, 'Chưa cấu hình FIREBASE_SERVICE_ACCOUNT_KEY trên máy chủ.');
  }
  return firebaseAuth();
}

export interface Caller {
  uid: string;
  email: string;
  studentCode: string;
}

const ACTVN_EMAIL_REGEX = /^.*@actvn\.edu\.vn$/;

export function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = header.trim().match(/^Bearer\s+(.+)$/);
  const token = match?.[1]?.trim();
  if (!token || token.length < 20 || token.length > 4096) return null;
  return token;
}

/**
 * Xác thực Firebase ID token và kiểm tra giống firestore.rules isActvnUser():
 * đã đăng nhập, email đã xác thực, đuôi @actvn.edu.vn.
 */
export async function verifyCaller(req: Request): Promise<Caller> {
  const token = extractBearer(req);
  if (!token) throw new HttpError(401, 'Thiếu token xác thực.', 'unauthenticated');

  let decoded;
  try {
    decoded = await firebaseAuth().verifyIdToken(token);
  } catch {
    throw new HttpError(401, 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.', 'unauthenticated');
  }

  const email = typeof decoded.email === 'string' ? decoded.email : '';
  if (
    decoded.email_verified !== true ||
    !email ||
    email.length > 150 ||
    !ACTVN_EMAIL_REGEX.test(email)
  ) {
    throw new HttpError(403, 'Chỉ tài khoản @actvn.edu.vn đã xác thực mới được truy cập.', 'permission-denied');
  }

  return {
    uid: decoded.uid,
    email,
    studentCode: email.split('@')[0].toUpperCase(),
  };
}

export async function isAdminCode(db: Queryable, studentCode: string): Promise<boolean> {
  const doc = await getDocument(db, 'users', studentCode);
  return doc?.role === 'admin';
}
