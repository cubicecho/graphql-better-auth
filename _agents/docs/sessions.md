# Sessions: bearer tokens and cookies

How a call finds its session through `headers`, and how to forward the cookies better-auth sets with `onResponseHeaders`.

## Bearer tokens

With better-auth's `bearer()` plugin, clients send `Authorization: Bearer <token>`, where `token` is in the result of `signInEmail`, `signUpEmail` or `magicLinkVerify`. Returning the request's headers from `headers` is enough.

`headers` is typed to return a `Headers`. On Node's `http` or Express, convert:

```ts
import type { IncomingMessage } from 'node:http';
import { betterAuthGraphQL } from '@cubicecho/graphql-better-auth';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from './auth.js';

interface Context {
  req: IncomingMessage;
}

export const built = betterAuthGraphQL<Context>(auth, {
  headers: (context) => fromNodeHeaders(context.req.headers),
  include: ['signInEmail', 'getSession', 'signOut'],
});
```

A request without a session is anonymous, whether `headers` returns an empty `Headers` or nothing.

Callbacks that better-auth hands a `request`, such as `sendVerificationEmail`, get one for the operation's REST route, with the headers you returned (less those that describe a body) and no body.

## Cookies

Pass the request's headers in, and copy the `set-cookie` headers that `onResponseHeaders` gets onto the HTTP response:

```ts
import { applyBetterAuthGraphQL, betterAuthGraphQL } from '@cubicecho/graphql-better-auth';
import { buildSchema, graphql } from 'graphql';
import { auth } from './auth.js';

interface Context {
  request: Request;
  responseHeaders: Headers;
}

const built = betterAuthGraphQL<Context>(auth, {
  headers: (context) => context.request.headers,
  include: ['signUpEmail', 'signInEmail', 'getSession', 'signOut'],
  onResponseHeaders: (headers, { context }) => {
    for (const cookie of headers.getSetCookie()) context.responseHeaders.append('set-cookie', cookie);
  },
});
const schema = applyBetterAuthGraphQL(buildSchema('type Query { ping: Boolean }'), built);

export async function handle(request: Request): Promise<Response> {
  const { query, variables } = (await request.json()) as { query: string; variables?: Record<string, unknown> };
  const context: Context = { request, responseHeaders: new Headers() };
  const result = await graphql({ schema, source: query, variableValues: variables, contextValue: context });
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const cookie of context.responseHeaders.getSetCookie()) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(result), { headers });
}
```

- Use `getSetCookie()` and `append`, so several cookies stay separate.
- The GraphQL endpoint must be on the same site as better-auth's `baseURL`. The cookies are `SameSite=Lax`, belong to the host that sets them, and are `Secure` with a `__Secure-` name when `baseURL` is https.
- A cookie-authenticated mutation needs CSRF protection of its own. better-auth's router-wide check doesn't run here: see [security.md](security.md).
- Forward the browser's `Origin` with its cookies. Sign-in with a cookie and no `Origin` or `Referer` fails with `Missing or null Origin`.
- `onResponseHeaders` is synchronous, and is not called when the endpoint fails or `around` answers without `next()`. With the bearer plugin, the headers also hold `set-auth-token`.

## OAuth sign-in

`signInSocial` returns the provider's `url` to send the browser to. It also sets a short-lived state cookie, and better-auth's HTTP callback checks it, so forward `set-cookie` even when the rest of the app uses bearer tokens. Mount better-auth's handler on the same host for `/callback/<provider>`.
