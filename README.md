<!-- AI agents: read llms.txt and _agents/docs/ for the full, version-matched API. -->

# @cubicecho/graphql-better-auth

[better-auth](https://www.better-auth.com/)'s endpoints as a GraphQL schema extension. Hand it an auth instance and it
gives back typed SDL and resolvers, so clients sign in, read the session and manage accounts through the GraphQL API
they already use.

Every `auth.api` endpoint a client may call becomes a query or a mutation. Arguments, result types and models come from
the instance itself, with the fields your config adds, so a new better-auth plugin brings its endpoints along. OAuth
callbacks and other redirect targets stay on HTTP.

## Install

```sh
npm install @cubicecho/graphql-better-auth better-auth graphql
```

Node 22 or later, ESM only. better-auth 1.7 or later, graphql 16 or 17.

## Quick start

Save this as `quick-start.mjs` and run `node quick-start.mjs`. Keep `baseURL` in your own config: without it, better-auth refuses a
sign-in from a browser, because a GraphQL request doesn't tell it its address.

```js
import { applyBetterAuthGraphQL, betterAuthGraphQL } from '@cubicecho/graphql-better-auth';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { bearer } from 'better-auth/plugins';
import { buildSchema, graphql } from 'graphql';

const auth = betterAuth({
  baseURL: 'http://localhost:3000',
  secret: 'replace-this-with-a-long-random-secret',
  database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  emailAndPassword: { enabled: true },
  plugins: [bearer()],
});

const built = betterAuthGraphQL(auth, {
  // Where better-auth finds the session: a cookie or a bearer token.
  headers: (context) => context.headers,
  include: ['signUpEmail', 'signInEmail', 'getSession', 'signOut'],
});

// Your own schema, with the auth fields added.
const schema = applyBetterAuthGraphQL(buildSchema('type Query { ping: Boolean }'), built);

const signUp = await graphql({
  schema,
  source: `mutation {
    signUpEmail(name: "Ada", email: "ada@example.com", password: "correct horse battery") { token }
  }`,
  contextValue: { headers: new Headers() },
});

const session = await graphql({
  schema,
  source: '{ getSession { user { name email } session { expiresAt } } }',
  contextValue: { headers: new Headers({ authorization: `Bearer ${signUp.data.signUpEmail.token}` }) },
});
console.log(JSON.stringify(session.data, null, 2));
```

Before you go live, read [Security](https://github.com/cubicecho/graphql-better-auth/blob/main/_agents/docs/security.md):
better-auth's rate limits and router-wide CSRF check don't run on GraphQL calls, so they are yours to add.

## Documentation

- [Install and wire it up](https://github.com/cubicecho/graphql-better-auth/blob/main/_agents/docs/01-install.md), on graphql-js or a schema-first server
- [Operations and types](https://github.com/cubicecho/graphql-better-auth/blob/main/_agents/docs/operations.md): what is served, and what stays on HTTP
- [Choose and change operations](https://github.com/cubicecho/graphql-better-auth/blob/main/_agents/docs/options.md)
- [Sessions](https://github.com/cubicecho/graphql-better-auth/blob/main/_agents/docs/sessions.md): bearer tokens and cookies
- [Errors](https://github.com/cubicecho/graphql-better-auth/blob/main/_agents/docs/errors.md)
- [Patched results](https://github.com/cubicecho/graphql-better-auth/blob/main/_agents/docs/patched-results.md)
- [Security](https://github.com/cubicecho/graphql-better-auth/blob/main/_agents/docs/security.md): what the host must check
- [Common mistakes](https://github.com/cubicecho/graphql-better-auth/blob/main/_agents/docs/common-mistakes.md)
- [Every export](https://cdn.jsdelivr.net/npm/@cubicecho/graphql-better-auth/llms.txt), as `llms.txt`
- [Changelog](https://github.com/cubicecho/graphql-better-auth/blob/main/CHANGELOG.md)

## License

[MIT](https://github.com/cubicecho/graphql-better-auth/blob/main/LICENSE)
