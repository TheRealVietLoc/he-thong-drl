import type { IncomingMessage, ServerResponse } from 'node:http';

export interface TimeApiResponse extends ServerResponse {
  status?: (code: number) => TimeApiResponse;
  json?: (payload: unknown) => void;
}

/**
 * Vercel Serverless Function: GET /api/time
 * Trả về thời gian thực của máy chủ (epoch milliseconds) không lưu cache.
 */
export default function handler(req: IncomingMessage, res: TimeApiResponse) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method && req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') {
    res.statusCode = 405;
    res.end(JSON.stringify({ ok: false, error: 'Method Not Allowed' }));
    return;
  }

  const payload = { serverTime: Date.now() };

  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const statusRes = res.status(200);
    if (typeof statusRes.json === 'function') {
      statusRes.json(payload);
      return;
    }
  }

  res.statusCode = 200;
  res.end(JSON.stringify(payload));
}
