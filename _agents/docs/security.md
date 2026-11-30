# Security: what the host must check

Which of better-auth's protections run on a GraphQL call and which don't, because a resolver calls `auth.api` with headers and no HTTP request, and what to add for those that don't.

Session, freshness and ownership checks run as usual, from `headers`. So do better-auth's `hooks` and database hooks. Checks made in better-auth's HTTP handler, or that need the request itself, don't run:

| Protection | Over GraphQL | Add |
| --- | --- | --- |
| `rateLimit` | not applied | a limiter in `before`, or in front of the server |
| Origin and CSRF check | not applied | an origin check, or a required custom header, on the GraphQL endpoint when it takes cookies |
| `trustedOrigins` check of `callbackURL` and other redirect arguments | not applied to the call; a link opened over HTTP is still checked | `omitArgs`, or set the value in `around` |
| Plugin `onRequest` / `onResponse` hooks (such as captcha) | not run | the same check in `before` |
| Arguments a plugin refuses from clients by looking for a request | accepted | `omitArgs`, or leave the operation out of `include` |

## Serve an allowlist

Always pass `include`. Then read each operation's arguments and omit those that name another user or a redirect:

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

Some plugin endpoints take a `userId` or `email` meant for server code, and refuse it from clients only when there is a request. Omit those arguments for every operation you serve, or leave the operation out. `describeOperations` lists every argument.

## Always return headers

better-auth treats a call with neither a request nor headers as trusted server code, and then acts for whichever `userId` the arguments name. `headers` must return a `Headers` for anonymous calls too. An empty `new Headers()` is anonymous; `undefined` is not.
