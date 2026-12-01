import type { AuthContext } from 'better-auth';
import { APIError, originCheckMiddleware } from 'better-auth/api';
import type { AuthLike, AuthOperation } from './operations.ts';

// What better-auth checks in its HTTP router, which a GraphQL call does not go through, and a caller would otherwise
// get around: the paths a config turns off, and where a call may redirect to. Both are better-auth's own rules, asked
// of it rather than written again.

/** better-auth's check, typed for a call: it declares no body, and reads one. */
const checkRedirects = originCheckMiddleware as unknown as (
  input: CheckedCall & { context: AuthContext },
) => Promise<void>;

/** A call as its endpoint will get it. */
export interface CheckedCall {
  body: Record<string, unknown>;
  query: Record<string, unknown>;
  request: Request;
}

/**
 * Refuses what better-auth's router would: an operation in `disabledPaths`, and a `callbackURL`, `redirectTo`,
 * `errorCallbackURL` or `newUserCallbackURL` outside `trustedOrigins`.
 *
 * @param auth - The auth instance the call goes to.
 * @param operation - The operation called.
 * @param call - What the endpoint will be sent.
 * @throws APIError when the call is refused.
 */
export async function routerChecks(auth: AuthLike, operation: AuthOperation, call: CheckedCall): Promise<void> {
  const context = (await auth.$context) as AuthContext | undefined;
  if (!context) return;
  // A plugin's `init` may add to these, so the context's options decide.
  if (context.options.disabledPaths?.includes(operation.path)) {
    throw APIError.fromStatus('NOT_FOUND', { message: 'Not Found' });
  }
  const { body, query, request } = call;
  if (request.method === 'GET') return;
  await checkRedirects({
    body,
    query,
    // Without its headers: with a cookie, the same middleware also checks the caller's origin, which is the host's to do
    // for a GraphQL request.
    request: new Request(request.url, { method: request.method }),
    context: await requestContext(context, operation, request),
  });
}

/**
 * The auth context as better-auth's handler makes it for a request: a copy, so what one request trusts is not trusted
 * for the next.
 */
async function requestContext(shared: AuthContext, operation: AuthOperation, request: Request): Promise<AuthContext> {
  const context: AuthContext = Object.create(Object.getPrototypeOf(shared), Object.getOwnPropertyDescriptors(shared));
  // Empty while it depends on the request, and where the paths in `disableOriginCheck` start.
  context.baseURL ||= request.url.slice(0, -operation.path.length);
  const { trustedOrigins } = shared.options;
  if (typeof trustedOrigins === 'function') {
    const added = await trustedOrigins(request);
    context.trustedOrigins = [...shared.trustedOrigins, ...added.filter((origin) => typeof origin === 'string')];
  }
  return context;
}
