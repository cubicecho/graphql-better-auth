import type { AuthLike, AuthOperation } from './operations.ts';

// better-auth tells a client's call from server code's by whether it carries a request: what only server code may
// do (act for a `userId` or `email` it names, call an endpoint closed to clients) is refused when there is one. A
// GraphQL caller is a client, so every call carries a request, standing for the REST one it takes the place of.

/** Where better-auth mounts its routes when `basePath` does not say. */
const DEFAULT_BASE_PATH = '/api/auth';

/** Stands in for an address nobody configured; only its path is ever matched. */
const FALLBACK_ORIGIN = 'http://localhost';

/** Headers that describe the GraphQL request's body, which is not this request's. */
const BODY_HEADERS = ['content-length', 'content-type', 'content-encoding', 'transfer-encoding'];

/**
 * The request a client would have sent to the operation's REST route, with no body: an endpoint is handed its body
 * already parsed.
 *
 * @param auth - The auth instance the call goes to.
 * @param operation - The operation called.
 * @param headers - The GraphQL request's headers; none is an anonymous caller.
 * @returns The request.
 */
export async function clientRequest(auth: AuthLike, operation: AuthOperation, headers: unknown): Promise<Request> {
  const own = toHeaders(headers);
  for (const name of BODY_HEADERS) own.delete(name);
  const base = await baseUrl(auth, own);
  const [method = 'GET'] = operation.methods;
  return new Request(`${base.replace(/\/+$/, '')}${operation.path}`, { method, headers: own });
}

/** A copy of what a host gave as headers, which plain JavaScript may have made a Node headers object, or nothing. */
function toHeaders(headers: unknown): Headers {
  if (headers instanceof Headers) return new Headers(headers);
  const out = new Headers();
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (value !== undefined && value !== null) out.set(name, Array.isArray(value) ? value.join(', ') : String(value));
  }
  return out;
}

/**
 * The address better-auth's routes are at: the one it resolved, or, when that depends on the request (a dynamic
 * `baseURL`, or none), the host the request names.
 */
async function baseUrl(auth: AuthLike, headers: Headers): Promise<string> {
  const resolved = (await auth.$context)?.baseURL;
  if (resolved) return resolved;
  const { baseURL, basePath = DEFAULT_BASE_PATH } = auth.options;
  const fallback = typeof baseURL === 'object' ? baseURL.fallback : undefined;
  const host = headers.get('host');
  const origin = host
    ? `${isLoopback(host) ? 'http' : 'https'}://${host}`
    : fallback
      ? new URL(fallback).origin
      : FALLBACK_ORIGIN;
  return `${origin}${basePath}`;
}

/**
 * Whether a `Host` header names this machine. better-auth takes the scheme of its links from the request's address when
 * nothing configures it, and a GraphQL request's headers do not say: it is `https`, as better-auth itself assumes of
 * headers alone, except on loopback.
 */
function isLoopback(host: string): boolean {
  const name = host
    .replace(/:\d+$/, '')
    .replace(/^\[|\]$/g, '')
    .toLowerCase();
  return name === 'localhost' || name.endsWith('.localhost') || name === '::1' || /^127(\.\d{1,3}){3}$/.test(name);
}
