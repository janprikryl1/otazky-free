const GENERIC_ERROR =
  "Nepodařilo se spojit se serverem. Zkontroluj připojení a zkus to znovu.";

const OFFLINE_ERROR =
  "Jsi offline. Jakmile se připojení obnoví, hra bude pokračovat.";

export class ApiRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
    this.name = "ApiRequestError";
  }
}

/** True when the moderator cookie expired and a new sign-in is needed. */
export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 401;
}

function offline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

async function parseBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function messageFrom(data: unknown, fallback: string): string {
  if (
    data &&
    typeof data === "object" &&
    "error" in data &&
    typeof (data as { error: unknown }).error === "string"
  ) {
    return (data as { error: string }).error;
  }
  return fallback;
}

/** A request with no answer by then is cut off, so it cannot hang forever. */
const DEFAULT_TIMEOUT_MS = 15_000;

async function request<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let response: Response;

    try {
      response = await fetch(url, {
        cache: "no-store",
        ...init,
        signal: controller.signal,
      });
    } catch {
      throw new ApiRequestError(offline() ? OFFLINE_ERROR : GENERIC_ERROR, 0);
    }

    const data = await parseBody(response);

    // the timeout can also cut off reading the body
    if (controller.signal.aborted) {
      throw new ApiRequestError(offline() ? OFFLINE_ERROR : GENERIC_ERROR, 0);
    }

    if (!response.ok) {
      throw new ApiRequestError(
        messageFrom(data, GENERIC_ERROR),
        response.status,
      );
    }

    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export function apiGet<T>(
  url: string,
  options?: { timeoutMs?: number },
): Promise<T> {
  return request<T>(url, undefined, options?.timeoutMs);
}

export function apiSend<T>(
  url: string,
  body?: unknown,
  method: "POST" | "PATCH" | "DELETE" = "POST",
  options?: { timeoutMs?: number },
): Promise<T> {
  return request<T>(
    url,
    {
      method,
      headers:
        body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    options?.timeoutMs,
  );
}

const SEND_ATTEMPTS = 3;
const SEND_TIMEOUT_MS = 8000;
const RETRY_BASE_MS = 600;

/** No reply, or the server is overloaded: the same request may yet succeed. */
function isTransient(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    (error.status === 0 || error.status === 429 || error.status >= 500)
  );
}

/**
 * POST that survives a flaky network. Use it only where the server treats a
 * repeated request as the same one, since the first may have got through.
 *
 * The attempts are few, spaced out and randomized, so that many phones
 * failing together do not come back together.
 */
export async function apiSendReliably<T>(
  url: string,
  body: unknown,
  options?: { shouldRetry?: () => boolean },
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await apiSend<T>(url, body, "POST", {
        timeoutMs: SEND_TIMEOUT_MS,
      });
    } catch (error) {
      if (attempt >= SEND_ATTEMPTS || !isTransient(error)) throw error;

      const delay = RETRY_BASE_MS * 2 ** (attempt - 1);
      await new Promise((resolve) =>
        setTimeout(resolve, delay * (0.5 + Math.random())),
      );

      if (options?.shouldRetry?.() === false) throw error;
    }
  }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : GENERIC_ERROR;
}
