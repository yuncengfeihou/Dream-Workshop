import type { Context } from 'hono';

export type HttpValidationStatus = 400 | 404 | 409;

export class HttpValidationError extends Error {
  public readonly status: HttpValidationStatus;
  public readonly code?: string;
  public readonly issues?: Array<{ path: string; message: string }>;

  constructor(
    message: string,
    status: HttpValidationStatus = 400,
    code?: string,
    issues?: Array<{ path: string; message: string }>,
  ) {
    super(message);
    this.name = 'HttpValidationError';
    this.status = status;
    this.code = code;
    this.issues = issues;
  }
}

/** 统一读取 JSON 请求体：畸形 JSON 一律抛 400 HttpValidationError（由 onError 收敛） */
export async function readJsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch (err) {
    if (err instanceof SyntaxError) {
      throw new HttpValidationError('请求体不是合法的 JSON 格式', 400);
    }
    throw err;
  }
}

export async function readJsonObject(c: Context): Promise<Record<string, unknown>> {
  const body = await readJsonBody(c);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpValidationError('请求体必须是 JSON 对象', 400);
  }
  return body as Record<string, unknown>;
}
