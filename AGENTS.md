# AGENTS.md

`@cubicecho/graphql-better-auth` builds a GraphQL schema extension (SDL and resolvers) from a better-auth instance.
Every `auth.api` endpoint a client may call becomes a field: GETs become queries and the rest become mutations. Body
and query schemas become arguments, and documented responses and models become types. Redirect targets (OAuth
callbacks, path-parameter routes) stay HTTP. It started inside [telos](https://github.com/cubicecho/telos), which is
still its main consumer.

## Commands

```bash
npm ci              # install
npm test            # vitest
npm run typecheck   # tsc --noEmit
npm run check       # biome check, then typecheck
npm run format      # biome format, writing its fixes
npm run build       # tsc -> dist/
npm run llms        # write llms.txt from _agents/docs/ and the exports (gitignored)
npm run docs:check  # page sizes, links, the README pointer and what ships; run llms first
```

`prepack` runs `build` and `llms`, so the published `llms.txt` always matches.

## Stack

- TypeScript, strict, ESM only. Source uses `.ts` import specifiers, which `tsc` rewrites to `.js` (`dist/`).
- Tests: vitest, against a real better-auth with the memory adapter (`src/*.test.ts`).
- Biome for lint and format.
- Peer dependencies: `better-auth` `^1.7.0`, `graphql` `^16 || ^17`. CI runs the suite against the lowest and latest
  of each.

## Layout

- `src/index.ts`: the public API and its options.
- `src/patches.ts`: the corrections to responses better-auth documents wrongly.
- `src/operations.ts`: reads endpoints and models off the auth instance.
- `src/sdl.ts`: JSON Schema to SDL.
- `src/resolvers.ts`: one resolver per operation, and the error mapping.
- `src/client-request.ts`: the request each call carries, standing for the REST one.
- `src/router-checks.ts`: the checks better-auth makes in its HTTP router, which a GraphQL call skips.
- `src/json-schema.ts`: the slice of JSON Schema better-auth uses, and its helpers.
- `_agents/docs/`: pages for agents using the package; they ship with it.

## Always

- Run `npm run check` and `npm test` before a commit, and `npm run llms` and `npm run docs:check` after a docs change.
- Update `_agents/docs/` with any change to the public API or to `BUILT_IN_PATCHES`. The README keeps the pitch, the
  install and one quick start, with absolute links.
- Derive the surface from the auth instance, never list it. Do not hardcode endpoint names except as exceptions
  (`HTTP_ONLY`, `REDIRECT_ARGS`, `USER_INPUT_PATHS`, `BUILT_IN_PATCHES`), each with a comment saying why.
- Call better-auth as a client: every call carries the request `clientRequest` makes. Without one, better-auth takes the
  caller for server code. A change here gets a case in `src/client-request.test.ts`, compared with the call over HTTP.
- Leave auth checks to better-auth: a resolver adds none of its own, and `router-checks.ts` asks better-auth for the ones
  in its router, with each case in `src/http-parity.test.ts` compared with the call over HTTP. Host rules go in `before` or `around`.
- Make what GraphQL cannot express (open records, unions of unlike things, untyped values) the JSON scalar rather than
  a guess.
- Keep `BUILT_IN_PATCHES` to places where better-auth's documented response is wrong. Every patch has a `reason`, and
  an `applies` check that is false once the docs are right, so a better-auth fix makes the patch step aside rather than
  double-patch. A new patch also gets a case in `src/patches.test.ts`, which compares the served fields with what the
  endpoint really returns. When better-auth has fixed one across the whole peer range, delete it.

## Ask first

- A new dependency, a public API change, or a wider peer range.

## Never

- Hand-edit or commit `llms.txt` or `_agents/docs/exports/`, write the package version in prose, or edit the version or
  `CHANGELOG.md`: releases write those.
- List all of `_agents` in `files`.

## Releases

semantic-release on `main`, from Conventional Commits (`feat:` minor, `fix:` patch, `feat!:` major). The release
workflow runs after the Test workflow passes, publishes to npm and tags `v<version>`.
