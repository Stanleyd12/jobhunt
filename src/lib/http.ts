/**
 * Polite fetch: one request at a time per host, with a minimum gap between requests,
 * a timeout, and an honest User-Agent. Every outbound call to a job site goes through here.
 */
const lastHit = new Map<string, number>();
const chains = new Map<string, Promise<unknown>>();

const DEFAULT_GAP_MS: Record<string, number> = {
  "www.linkedin.com": 6000,
};

export const USER_AGENT =
  process.env.JOBHUNT_USER_AGENT ??
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/** Hosts that told us to slow down, and until when (ms epoch). Requests to them fail fast until then. */
const cooldownUntil = new Map<string, number>();

export class ThrottledError extends Error {
  constructor(public host: string) {
    super(`${host} asked us to slow down`);
  }
}

export function isCoolingDown(host: string): boolean {
  return (cooldownUntil.get(host) ?? 0) > Date.now();
}

export class HttpError extends Error {
  constructor(
    public status: number,
    public url: string,
  ) {
    super(`HTTP ${status} for ${url}`);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * On HTTP 429 (too many requests): wait a minute and try once more. If the site still refuses,
 * stop calling it for 30 minutes so we never hammer it.
 */
export async function politeFetch(
  url: string,
  init: RequestInit & { gapMs?: number; timeoutMs?: number } = {},
): Promise<Response> {
  const host = new URL(url).host;
  if (isCoolingDown(host)) throw new ThrottledError(host);
  let res = await rawFetch(url, init);
  if (res.status === 429) {
    await sleep(Number(process.env.JOBHUNT_429_WAIT_MS ?? 60000));
    res = await rawFetch(url, init);
    if (res.status === 429) {
      cooldownUntil.set(host, Date.now() + 30 * 60 * 1000);
      throw new ThrottledError(host);
    }
  }
  return res;
}

async function rawFetch(url: string, init: RequestInit & { gapMs?: number; timeoutMs?: number }): Promise<Response> {
  const host = new URL(url).host;
  const gap = init.gapMs ?? DEFAULT_GAP_MS[host] ?? 500;
  const prev = chains.get(host) ?? Promise.resolve();
  const run = prev.then(async () => {
    const wait = (lastHit.get(host) ?? 0) + gap + Math.random() * gap * 0.5 - Date.now();
    if (wait > 0) await sleep(wait);
    lastHit.set(host, Date.now());
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 20000);
    try {
      return await fetch(url, {
        ...init,
        signal: ctrl.signal,
        headers: { "User-Agent": USER_AGENT, Accept: "*/*", ...(init.headers ?? {}) },
      });
    } finally {
      clearTimeout(t);
    }
  });
  chains.set(
    host,
    run.catch(() => undefined),
  );
  return run;
}

export async function getJson<T>(url: string, init?: Parameters<typeof politeFetch>[1]): Promise<T | null> {
  const res = await politeFetch(url, { ...init, headers: { Accept: "application/json" } });
  if (res.status === 404) return null;
  if (!res.ok) throw new HttpError(res.status, url);
  return (await res.json()) as T;
}

export async function getText(url: string, init?: Parameters<typeof politeFetch>[1]): Promise<string | null> {
  const res = await politeFetch(url, init);
  if (res.status === 404) return null;
  if (!res.ok) throw new HttpError(res.status, url);
  return res.text();
}
