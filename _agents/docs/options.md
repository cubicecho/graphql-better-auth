# Choose and change operations

How to choose which operations are served, rename fields and types, change one operation's arguments, result or call, and run your own rules before every call.

- [Choose operations and names](#choose-operations-and-names)
- [Change one operation](#change-one-operation)
- [Rules before every call](#rules-before-every-call)
- [An instance rebuilt at runtime](#an-instance-rebuilt-at-runtime)

Every option keyed by an operation uses the better-auth **endpoint name** (the key on `auth.api`, such as `signInEmail`), even when `fieldName` renames the field. A name that matches nothing is ignored without an error.

## Choose operations and names

```ts
import { betterAuthGraphQL } from '@cubicecho/graphql-better-auth';
import { auth } from './auth.js';

interface Context {
  headers: Headers;
}

export const built = betterAuthGraphQL<Context>(auth, {
  headers: (context) => context.headers,
  // An allowlist, or a predicate: (operation) => operation.path.startsWith('/sign-in').
  include: ['signInEmail', 'getSession', 'listSessions', 'signOut'],
  // Applied after `include`.
  exclude: ['listSessions'],
  // The kind to serve instead of the derived one.
  kinds: { getSession: 'mutation' },
  // authSignInEmail, authGetSession, …
  fieldName: ({ name }) => `auth${name.charAt(0).toUpperCase()}${name.slice(1)}`,
  // BaUser, BaSignInEmailResult instead of AuthUser, AuthSignInEmailResult.
  typePrefix: 'Ba',
  // The scalar names your schema uses. Defaults: DateTime and JSON.
  scalars: { dateTime: 'Timestamp', json: 'JSONObject' },
});
```

Two operations given the same field name fail when the schema is built.

## Change one operation

```ts
import { betterAuthGraphQL } from '@cubicecho/graphql-better-auth';
import { auth } from './auth.js';

interface Context {
  headers: Headers;
}

export const built = betterAuthGraphQL<Context>(auth, {
  headers: (context) => context.headers,
  include: ['signInMagicLink', 'magicLinkVerify'],
  operations: {
    signInMagicLink: {
      // Arguments not to offer: not meant for clients, or set by `around`.
      omitArgs: ['callbackURL', 'errorCallbackURL', 'newUserCallbackURL', 'metadata'],
      // A JSON Schema to serve instead, or a function of the documented one.
      result: (documented) => ({
        ...documented,
        properties: { ...documented?.properties, sentTo: { type: 'string' } },
      }),
      around: async (call, next) => {
        call.body.email = String(call.body.email).toLowerCase();
        return { ...((await next()) as object), sentTo: call.body.email };
      },
    },
    magicLinkVerify: {
      // A model reference becomes that model's type (AuthUser).
      result: {
        type: 'object',
        properties: { token: { type: 'string' }, user: { $ref: '#/components/schemas/User' } },
        required: ['token', 'user'],
      },
    },
  },
});
```

- `omitArgs` removes arguments from the schema, so a query that sends one is refused.
- `result` as a function gets the documented schema after the built-in patches. Returning `undefined` serves the result as `JSON`.
- `around` may change `call.body` and `call.query` before `next()`, change the result after it, or answer without calling `next()`. An error from `next()` has already been through `mapError`. What `around` throws has not.

## Rules before every call

`before` runs ahead of every call, and throwing refuses it. better-auth checks the session and ownership itself, but applies neither its rate limits nor its router-wide CSRF check: see [security.md](security.md).

```ts
import { betterAuthGraphQL } from '@cubicecho/graphql-better-auth';
import { GraphQLError } from 'graphql';
import { auth } from './auth.js';

interface Context {
  headers: Headers;
  allow: (key: string) => Promise<boolean>;
}

export const built = betterAuthGraphQL<Context>(auth, {
  headers: (context) => context.headers,
  before: async ({ operation, context }) => {
    if (operation.kind === 'mutation' && !(await context.allow(operation.name))) {
      throw new GraphQLError('Too many requests', { extensions: { code: 'TOO_MANY_REQUESTS' } });
    }
  },
});
```

`before`, `around`, `onResponseHeaders` and `mapError` all get the same `call`: `{ operation, args, context, info, body, query }`. An error `before` throws reaches the caller as it is, without `mapError`.

## An instance rebuilt at runtime

`auth` returns the instance that serves a request. The schema stays the one built from the first argument, so both need the same endpoints. An endpoint missing from the runtime instance throws `auth.api.<name> is gone`.

```ts
import { betterAuthGraphQL } from '@cubicecho/graphql-better-auth';
import { auth } from './auth.js';

interface Context {
  headers: Headers;
  auth: typeof auth;
}

export const built = betterAuthGraphQL<Context>(auth, {
  headers: (context) => context.headers,
  auth: (context) => context.auth,
});
```

`headers` and `onResponseHeaders` are in [sessions.md](sessions.md), `mapError` in [errors.md](errors.md), and `builtInPatches` in [patched-results.md](patched-results.md).
