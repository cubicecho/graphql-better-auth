# Patched results

The built-in corrections to responses better-auth documents wrongly, how to turn them off, and how they combine with your own `operations.<name>.result`.

Result types come from each endpoint's documented response, and some documents are wrong:

| Endpoint | Documented | Returns |
| --- | --- | --- |
| `magicLinkVerify` | `{ session, user }` | also the session `token` |
| `updateUser` | `{ user }` | `{ status: true }` |

`BUILT_IN_PATCHES` corrects them. Each patch has a `reason`, an `applies(documented)` check and a `fix(documented)`. A patch applies only while the mistake is in the document, so a better-auth that has fixed its docs is served as documented.

The order is: documented response, then the built-in patch, then your `operations.<name>.result`, which gets the patched schema.

## Serve the documents unchanged

`builtInPatches: false` serves better-auth's documents as they are. `updateUser { status }` then no longer validates.

```ts
import { betterAuthGraphQL } from '@cubicecho/graphql-better-auth';
import { auth } from './auth.js';

interface Context {
  headers: Headers;
}

export const built = betterAuthGraphQL<Context>(auth, {
  headers: (context) => context.headers,
  builtInPatches: false,
});
```

## Correct a response yourself

Use `operations.<name>.result` when a result type lacks a field the endpoint returns, or requires one it doesn't. See [options.md](options.md).

`patchResult` applies a patch outside the schema builder, for example to operations from `describeOperations`. Its third argument replaces the built-in set:

```ts
import { BUILT_IN_PATCHES, describeOperations, patchResult } from '@cubicecho/graphql-better-auth';
import { auth } from './auth.js';

for (const [name, { reason }] of Object.entries(BUILT_IN_PATCHES)) console.log(name, reason);

export const operations = describeOperations(auth).map((operation) => ({
  ...operation,
  result: patchResult(operation.name, operation.result),
}));
```
