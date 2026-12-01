# Common mistakes

Mistakes that are easy to make with this package, what each one does, and the fix.

- [Relying on better-auth's rate limits and CSRF check](#relying-on-better-auths-rate-limits-and-csrf-check)
- [Offering redirect arguments](#offering-redirect-arguments)
- [Leaving out `baseURL` or `trustedOrigins`](#leaving-out-baseurl-or-trustedorigins)
- [Serving everything](#serving-everything)
- [Cookie sessions without `onResponseHeaders`](#cookie-sessions-without-onresponseheaders)
- [Keying options by the field name](#keying-options-by-the-field-name)
- [Branching on `extensions.code`](#branching-on-extensionscode)
- [Dropping the schema `applyBetterAuthGraphQL` returns](#dropping-the-schema-applybetterauthgraphql-returns)
- [Raw `typeDefs` on a schema-first server](#raw-typedefs-on-a-schema-first-server)
- [A `DateTime` scalar that only takes `Date`](#a-datetime-scalar-that-only-takes-date)
- [Adding fields in `around` without `result`](#adding-fields-in-around-without-result)

The snippets are the options to pass to `betterAuthGraphQL`, unless they show a whole file. [01-install.md](01-install.md) has the wiring around them.

## Relying on better-auth's rate limits and CSRF check

Both run in better-auth's HTTP handler, which a GraphQL call doesn't go through. `rateLimit` counts no GraphQL call, and a cookie-authenticated mutation such as `updateUser` gets no origin check from better-auth. Do both in `before` or in front of the server, as [security.md](security.md) shows.

## Offering redirect arguments

Only `requestPasswordReset`'s `redirectTo` is checked against `trustedOrigins` on the call. `callbackURL`, `errorCallbackURL` and `newUserCallbackURL` are not. Omit them, and set the one you need in `around`:

```ts
import type { BetterAuthGraphQLOptions } from '@cubicecho/graphql-better-auth';

export const options: BetterAuthGraphQLOptions<{ headers: Headers }> = {
  headers: (context) => context.headers,
  include: ['signInSocial'],
  operations: {
    signInSocial: {
      omitArgs: ['callbackURL', 'errorCallbackURL', 'newUserCallbackURL'],
      around: async (call, next) => {
        call.body.callbackURL = 'https://app.example.com/welcome';
        return next();
      },
    },
  },
};
```

## Leaving out `baseURL` or `trustedOrigins`

Sign-in works from a script and fails with `Invalid origin` from a browser, because `signInEmail`, `signUpEmail`, `signInMagicLink` and `sendVerificationOTP` check the caller's `Origin`. Set `baseURL`, and list in `trustedOrigins` every other origin your pages are served from:

```ts
import { betterAuth } from 'better-auth';

export const auth = betterAuth({
  baseURL: 'https://api.example.com',
  trustedOrigins: ['https://app.example.com'],
});
```

A server that forwards a browser's cookies must forward its `Origin` too, or those calls fail with `Missing or null Origin`.

## Serving everything

Without `include`, every client endpoint of every plugin becomes a field, with all its arguments, and so does each one a plugin adds later. List what your clients use:

```ts
import type { BetterAuthGraphQLOptions } from '@cubicecho/graphql-better-auth';

export const options: BetterAuthGraphQLOptions<{ headers: Headers }> = {
  headers: (context) => context.headers,
  include: ['createApiKey', 'listApiKeys'],
  operations: { createApiKey: { omitArgs: ['userId'] } }, // refused from clients, so not worth offering
};
```

## Cookie sessions without `onResponseHeaders`

Sign-in succeeds, but the next request has no session, because the `set-cookie` headers go only to `onResponseHeaders`. The same goes for `signInSocial`'s state cookie.

```ts
import type { BetterAuthGraphQLOptions } from '@cubicecho/graphql-better-auth';

interface Context {
  request: Request;
  responseHeaders: Headers;
}

export const options: BetterAuthGraphQLOptions<Context> = {
  headers: (context) => context.request.headers,
  onResponseHeaders: (headers, { context }) => {
    // Then copy context.responseHeaders onto the HTTP response.
    for (const cookie of headers.getSetCookie()) context.responseHeaders.append('set-cookie', cookie);
  },
};
```

## Keying options by the field name

`include`, `exclude`, `kinds` and `operations` take the endpoint name. A field name there matches nothing and raises no error, so `include` serves no fields, and `exclude` hides none.

```ts
import type { BetterAuthGraphQLOptions } from '@cubicecho/graphql-better-auth';

export const options: BetterAuthGraphQLOptions<{ headers: Headers }> = {
  headers: (context) => context.headers,
  fieldName: ({ name }) => `auth${name.charAt(0).toUpperCase()}${name.slice(1)}`,
  include: ['getSession'], // not 'authGetSession', which is the field
};
```

## Branching on `extensions.code`

`code` comes from the HTTP status, so a wrong password and a missing session are both `UNAUTHENTICATED`, and a spent magic link is `BAD_USER_INPUT`. Branch on `extensions.authCode`:

```ts
import type { GraphQLFormattedError } from 'graphql';

export function isWrongPassword(error: GraphQLFormattedError): boolean {
  return error.extensions?.authCode === 'INVALID_EMAIL_OR_PASSWORD';
}
```

## Dropping the schema `applyBetterAuthGraphQL` returns

It returns a new schema and leaves the one it was given unchanged. Serve the returned one.

```ts
import { applyBetterAuthGraphQL, betterAuthGraphQL } from '@cubicecho/graphql-better-auth';
import { buildSchema } from 'graphql';
import { auth } from './auth.js';

const base = buildSchema('type Query { ping: Boolean }');
const built = betterAuthGraphQL<{ headers: Headers }>(auth, { headers: (context) => context.headers });
export const schema = applyBetterAuthGraphQL(base, built); // `base` still has no auth fields
```

## Raw `typeDefs` on a schema-first server

Only `applyBetterAuthGraphQL` declares the scalars and creates missing root types. With `built.typeDefs`:

- `Unknown type "DateTime"`: declare `built.scalars.dateTime` and `built.scalars.json`.
- `Cannot extend type "Mutation" because it is not defined`: declare `type Mutation` (and `type Query`) in your own type definitions.
- `"Mutation" defined in resolvers, but not in schema`: every operation is a query, so `built.resolvers.Mutation` is empty. Pass only the roots that have fields:

```ts
import { betterAuthGraphQL } from '@cubicecho/graphql-better-auth';
import { auth } from './auth.js';

const built = betterAuthGraphQL<{ headers: Headers }>(auth, {
  headers: (context) => context.headers,
  include: ['getSession'],
});
export const resolvers = Object.fromEntries(
  Object.entries(built.resolvers).filter(([, fields]) => Object.keys(fields).length > 0),
);
```

## A `DateTime` scalar that only takes `Date`

Resolvers return dates as ISO strings, as better-auth's REST routes do. A host scalar whose `serialize` calls `value.toISOString()` fails on every date field. Accept both:

```ts
import { GraphQLScalarType } from 'graphql';

export const DateTime = new GraphQLScalarType({
  name: 'DateTime',
  serialize: (value) => (value instanceof Date ? value.toISOString() : String(value)),
});
```

## Adding fields in `around` without `result`

`around` changes the value, not the type, so a field it adds can't be selected. Add it to `result` as well, as [options.md](options.md) does. The reverse holds too: a field that `result` lists as `required` must always be returned, or the call fails with `Cannot return null for non-nullable field`.
