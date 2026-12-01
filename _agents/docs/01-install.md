# Install and wire it up

How to install the package, add better-auth's fields to a graphql-js schema with `applyBetterAuthGraphQL`, and use the raw `typeDefs` and `resolvers` on a schema-first server instead.

- [The auth instance](#the-auth-instance)
- [On a graphql-js schema](#on-a-graphql-js-schema)
- [On a schema-first server](#on-a-schema-first-server)
- [Keep better-auth's HTTP routes](#keep-better-auths-http-routes)

```sh
npm install @cubicecho/graphql-better-auth better-auth graphql
```

`better-auth` `^1.7.0` and `graphql` `^16 || ^17` are peer dependencies. Node 22 or later, ESM only.

## The auth instance

The other pages import this file as `./auth.js`. Replace the memory adapter with your database, set `baseURL` to where better-auth is served, and add `trustedOrigins` for pages on other origins: sign-in from a browser depends on both. See [security.md](security.md).

```ts
// auth.ts
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { bearer, magicLink } from 'better-auth/plugins';

export const auth = betterAuth({
  baseURL: 'http://localhost:3000',
  secret: 'replace-this-with-a-long-random-secret',
  database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  emailAndPassword: { enabled: true },
  plugins: [
    bearer(),
    magicLink({
      sendMagicLink: async ({ email, token }) => console.log(`magic link token for ${email}: ${token}`),
    }),
  ],
});
```

## On a graphql-js schema

This is the default: it works with any `GraphQLSchema`, whatever built it.

```ts
import { applyBetterAuthGraphQL, betterAuthGraphQL } from '@cubicecho/graphql-better-auth';
import { buildSchema, graphql } from 'graphql';
import { auth } from './auth.js';

interface Context {
  headers: Headers;
}

const built = betterAuthGraphQL<Context>(auth, {
  // Where better-auth finds the session: a cookie or a bearer token.
  headers: (context) => context.headers,
  include: ['signUpEmail', 'signInEmail', 'getSession', 'signOut'],
});

// Returns a new schema. The one passed in is unchanged.
const schema = applyBetterAuthGraphQL(buildSchema('type Query { ping: Boolean }'), built);

const contextValue: Context = { headers: new Headers() };
const result = await graphql({ schema, contextValue, source: '{ getSession { user { email } } }' });
console.log(result.data); // { getSession: null }
```

`applyBetterAuthGraphQL` declares the `DateTime` and `JSON` scalars when the schema lacks them, and creates `Query` or `Mutation` when they are missing. It throws when a field it adds is already on the root type. The resolvers the schema already had stay.

Set `include`. Without it every client endpoint is served, including those a plugin adds later. See [operations.md](operations.md) for what that covers and [security.md](security.md) for why it matters.

## On a schema-first server

`typeDefs` holds the types, then `extend type Query` and `extend type Mutation`. Three things are then yours: declare the scalars, declare `Query` and `Mutation`, and leave out a root in `resolvers` that has no fields. For GraphQL Yoga (Apollo Server takes the same `typeDefs` and `resolvers`):

```ts
import { betterAuthGraphQL } from '@cubicecho/graphql-better-auth';
import { createSchema, createYoga } from 'graphql-yoga';
import { auth } from './auth.js';

interface Context {
  request: Request;
}

const built = betterAuthGraphQL<Context>(auth, {
  headers: (context) => context.request.headers,
  include: ['signUpEmail', 'signInEmail', 'getSession', 'signOut'],
});

const schema = createSchema<Context>({
  typeDefs: [
    `scalar ${built.scalars.dateTime}
     scalar ${built.scalars.json}
     type Query { ping: Boolean }
     type Mutation { ping: Boolean }`,
    built.typeDefs,
  ],
  resolvers: built.resolvers,
});

export const yoga = createYoga({ schema });
```

## Keep better-auth's HTTP routes

Mount better-auth's own handler too, for what a browser is sent to: OAuth callbacks, emailed verification links, password-reset links. They are not served over GraphQL.
