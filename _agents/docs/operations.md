# Operations and types

How the GraphQL surface is derived from the auth instance: which endpoints become fields, which are queries and which mutations, where arguments and result types come from, and what stays on HTTP.

Every field is read off `auth.api`, so adding a better-auth plugin adds its endpoints. Nothing is listed by hand, and nothing checks the names you pass in options against that list.

- [Which endpoints are served](#which-endpoints-are-served)
- [Query or mutation](#query-or-mutation)
- [Arguments](#arguments)
- [Result types](#result-types)
- [List what an instance serves](#list-what-an-instance-serves)

## Which endpoints are served

Every endpoint a client may call, except:

| Left out | Why |
| --- | --- |
| Endpoints with no path, or marked server-only (`setPassword`, `verifyApiKey`, `verifyPassword`) | better-auth doesn't offer them to clients |
| Routes with path parameters (`/callback/:id`, `/reset-password/:token`) | a browser is redirected to them |
| `ok`, `error` | a health check and an HTML page |
| A path in better-auth's `disabledPaths` | the config turns it off |

`include` and `exclude` narrow the rest. See [options.md](options.md).

## Query or mutation

- A GET is a **query**.
- A GET that takes a `token` (`verifyEmail`, `magicLinkVerify`, `deleteUserCallback`) is a **mutation**, because it spends a one-time token.
- Everything else is a **mutation**.

`kinds` overrides one endpoint.

## Arguments

The top-level keys of the endpoint's body and query schemas become arguments.

- A key that both body and query take is one argument, sent to both.
- On a GET, `callbackURL`, `errorCallbackURL` and `newUserCallbackURL` are dropped, because they turn the JSON answer into a redirect.
- `signUpEmail` and `updateUser` also take `user.additionalFields` and the user fields plugins add, except those with `input: false`.
- An endpoint whose body keys aren't known ahead (`updateSession`) takes one `input: JSON` argument: the whole body.
- `null` means "not given", unless the field can be null, where it clears the value. `updateUser(name: null, image: null)` keeps the name and clears the image.
- Dates go in as `String`, enums as `String`.

## Result types

- A documented response becomes `Auth<Endpoint>Result`, for example `AuthSignInEmailResult`.
- better-auth's models become `AuthUser`, `AuthSession` and so on, from your config: `additionalFields` are there, and fields with `returned: false` are not.
- `date-time` strings become the `DateTime` scalar. Resolvers return JSON, so its values are ISO strings.
- What GraphQL can't express (open records, unions of unlike things, untyped or undocumented responses) becomes the `JSON` scalar, which takes no selection set.
- An `id` string becomes `ID`. A field is non-null when the document requires it.

A `type` or argument is only as right as better-auth's OpenAPI metadata. See [patched-results.md](patched-results.md) for the corrections.

## List what an instance serves

`describeOperations` returns the operations before any option applies, and `describeModels` the models as JSON Schema. Use them to pick an `include` list or to generate something else.

```ts
import { describeModels, describeOperations } from '@cubicecho/graphql-better-auth';
import { auth } from './auth.js';

for (const { name, kind, path, args } of describeOperations(auth)) {
  console.log(kind, name, path, Object.keys(args));
}

console.log(Object.keys(describeModels(auth.options))); // ['User', 'Session', …]
```
