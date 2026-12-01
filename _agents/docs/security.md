# Security: what the host must check

Which of better-auth's protections run on a GraphQL call, which run only in its HTTP handler and so stay the host's job, and what to add for those.

A resolver calls `auth.api` as a client. It passes the headers you return and a `Request` for the operation's REST route, but the call doesn't go through better-auth's HTTP handler.

- [What better-auth checks](#what-better-auth-checks)
- [What the host must add](#what-the-host-must-add)
- [Set `baseURL` and `trustedOrigins`](#set-baseurl-and-trustedorigins)
- [Serve an allowlist](#serve-an-allowlist)
- [Anonymous callers](#anonymous-callers)

## What better-auth checks

These run as they do over HTTP:

- Session, freshness and ownership checks, better-auth's `hooks`, and database hooks.
- What better-auth keeps for server code: arguments such as `userId` that a client may not name, and endpoints a plugin closes to clients. Both fail with the REST route's error.
- The origin check of `signInEmail`, `signUpEmail`, `signInMagicLink` and `sendVerificationOTP`. It applies to a call with a cookie, `Origin`, `Referer` or `Sec-Fetch-*` header, and refuses it unless its `Origin` (else its `Referer`) is in `trustedOrigins`.
- The check of `callbackURL`, `errorCallbackURL`, `newUserCallbackURL` and `redirectTo` against `trustedOrigins`. It runs on what is sent to better-auth, so it covers a value `around` sets too. A path on better-auth's own site, such as `/home`, always passes.
- `disabledPaths`. The operation is left out of the schema. One that only the instance `auth(context)` returns disables, or a plugin does, is refused as `NOT_FOUND`.

A refused origin or redirect is a `FORBIDDEN` error. See [errors.md](errors.md) for the codes.

## What the host must add

These run only in better-auth's HTTP handler:

| Protection | Over GraphQL | Add |
| --- | --- | --- |
| `rateLimit` | not applied | a limiter in `before`, or in front of the server |
| Router-wide CSRF check of calls that carry a cookie | not applied beyond the operations named above | an origin check, or a required custom header, on the GraphQL endpoint when it takes cookies |
| Plugin `onRequest` and `onResponse` hooks (such as captcha) and router `middlewares` | not run | the same check in `before` |

## Set `baseURL` and `trustedOrigins`

`trustedOrigins` holds the origins of the pages that call your GraphQL endpoint. `baseURL`'s own origin is always trusted.

- Set `baseURL`. Without it, better-auth has no origin of its own to trust on a GraphQL call, and refuses a sign-in from a browser, and an absolute `callbackURL`, whose origin `trustedOrigins` doesn't list.
- With a `baseURL` of `allowedHosts` and no `protocol`, emailed links are `https`, and `http` on loopback. Set `protocol` for a host served over `http` anywhere else.
- With a string `baseURL`, `requestPasswordReset` also checks `redirectTo` against a fixed list. When `trustedOrigins` is a function, origins it adds only for a given request don't count there.
- better-auth turns its origin checks off under `NODE_ENV=test`. To test them, set `advanced: { disableOriginCheck: false, disableCSRFCheck: false }`.

## Serve an allowlist

Always pass `include`. Then read each operation's arguments (`describeOperations` lists them) and omit what your clients have no use for:

```ts
import { betterAuthGraphQL } from '@cubicecho/graphql-better-auth';
import { GraphQLError } from 'graphql';
import { auth } from './auth.js';

interface Context {
  headers: Headers;
  allow: (key: string) => Promise<boolean>;
}

const allowedOrigins = new Set(['https://app.example.com']);

export const built = betterAuthGraphQL<Context>(auth, {
  headers: (context) => context.headers,
  include: ['signInMagicLink', 'magicLinkVerify', 'getSession', 'signOut'],
  operations: {
    signInMagicLink: { omitArgs: ['callbackURL', 'errorCallbackURL', 'newUserCallbackURL', 'metadata'] },
  },
  before: async ({ operation, context }) => {
    const origin = context.headers.get('origin');
    if (operation.kind === 'mutation' && origin && !allowedOrigins.has(origin)) {
      throw new GraphQLError('Origin not allowed', { extensions: { code: 'FORBIDDEN' } });
    }
    const address = context.headers.get('x-forwarded-for') ?? 'unknown';
    if (!(await context.allow(`${operation.name}:${address}`))) {
      throw new GraphQLError('Too many requests', { extensions: { code: 'TOO_MANY_REQUESTS' } });
    }
  },
});
```

`x-forwarded-for` is only as good as the proxy that sets it. A mutation changed to a query with `kinds` needs the same check.

## Anonymous callers

A call whose `headers` hold no session is anonymous. `new Headers()` and `undefined` mean the same, so a call never runs as trusted server code. To act for a user without their session, call `auth.api` from your own resolver.
