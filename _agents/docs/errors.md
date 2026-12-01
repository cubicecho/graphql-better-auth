# Errors

What a failed call looks like to a client, which code to branch on, and how to change errors with `mapError`.

`toGraphQLError` is the default `mapError`. It turns better-auth's `APIError` into a `GraphQLError` with better-auth's message and two extensions:

- **`extensions.authCode`** is better-auth's own code (`INVALID_EMAIL_OR_PASSWORD`, `INVALID_TOKEN`). Clients branch on this one. It is absent when better-auth gives no code, as for a call without a session.
- **`extensions.code`** is a coarse code from the HTTP status:

| Status | `extensions.code` |
| --- | --- |
| 400, 422 | `BAD_USER_INPUT` |
| 401 | `UNAUTHENTICATED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT` |
| 429 | `TOO_MANY_REQUESTS` |
| a redirect (3xx) | `BAD_USER_INPUT` |

Some endpoints fail by redirecting: spending a magic link twice redirects to `?error=INVALID_TOKEN`. That code is read out of the URL into `authCode`, in upper case.

Anything else (another status, a database error) is thrown unchanged, so your server has to mask unexpected errors.

Origin and redirect checks fail as `FORBIDDEN`, with an `authCode` of `INVALID_ORIGIN`, `MISSING_OR_NULL_ORIGIN`, `INVALID_CALLBACK_URL`, `INVALID_ERROR_CALLBACK_URL`, `INVALID_NEW_USER_CALLBACK_URL` or `INVALID_REDIRECT_URL`. [security.md](security.md) lists the operations they cover.

## Change what clients see

`mapError` gets what the endpoint threw, and what it **returns** is thrown to the caller. Build on `toGraphQLError`, which leaves errors it doesn't know alone:

```ts
import { betterAuthGraphQL, toGraphQLError } from '@cubicecho/graphql-better-auth';
import { GraphQLError } from 'graphql';
import { auth } from './auth.js';

interface Context {
  headers: Headers;
}

export const built = betterAuthGraphQL<Context>(auth, {
  headers: (context) => context.headers,
  mapError: (error, { operation }) => {
    const mapped = toGraphQLError(error);
    if (mapped instanceof GraphQLError) return mapped;
    console.error(`${operation.name} failed`, error);
    return new GraphQLError('Something went wrong', { extensions: { code: 'INTERNAL_SERVER_ERROR' } });
  },
});
```

Errors from `headers` and `onResponseHeaders` also go through `mapError`. Errors from `before`, and those `around` throws itself, don't.
