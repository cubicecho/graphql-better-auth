import { type BetterAuthOptions, betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { magicLink } from 'better-auth/plugins';
import { buildSchema, type ExecutionResult, graphql } from 'graphql';
import { describe, expect, it } from 'vitest';
import { applyBetterAuthGraphQL, betterAuthGraphQL } from './index.ts';

// better-auth's HTTP router limits where a call may redirect to, and turns off `disabledPaths`. A GraphQL call does not
// go through the router, so each of these is compared with the same call over HTTP.

const ORIGIN = 'https://app.example.com';
const UNTRUSTED = 'https://untrusted.example.net';
const PASSWORD = 'correct horse battery';

type Options = Omit<BetterAuthOptions, 'database' | 'secret'>;

async function setup(options: Options = {}, requestOrigin = ORIGIN) {
  const sent: string[] = [];
  const auth = betterAuth({
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    secret: 'a-test-secret-that-is-long-enough-for-better-auth',
    baseURL: ORIGIN,
    emailAndPassword: { enabled: true, sendResetPassword: async () => undefined },
    emailVerification: { sendVerificationEmail: async () => undefined },
    socialProviders: { github: { clientId: 'id', clientSecret: 'secret' } },
    rateLimit: { enabled: false },
    ...options,
    // better-auth turns these off under NODE_ENV=test, where nothing else would notice them missing.
    advanced: { disableOriginCheck: false, disableCSRFCheck: false, ...options.advanced },
    plugins: [
      magicLink({
        sendMagicLink: async ({ url }) => {
          sent.push(url);
        },
      }),
      ...(options.plugins ?? []),
    ],
  });
  const built = betterAuthGraphQL<{ headers: Headers }>(auth, { headers: (context) => context.headers });
  const schema = applyBetterAuthGraphQL(buildSchema('type Query { ping: Boolean }'), built);
  const headers = { host: new URL(requestOrigin).host };
  const run = (name: string, body: Record<string, unknown>, extra: Record<string, string> = {}) =>
    graphql({
      schema,
      source: `mutation { ${name}(${Object.entries(body)
        .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
        .join(', ')}) { __typename } }`,
      contextValue: { headers: new Headers({ ...headers, ...extra }) },
    });
  const http = (path: string, body: Record<string, unknown>, extra: Record<string, string> = {}) =>
    auth.handler(
      new Request(`${requestOrigin}/api/auth${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers, ...extra },
        body: JSON.stringify(body),
      }),
    );
  return { auth, built, run, http, sent };
}

/** What each refusal is: better-auth's own code, or null when the call was not refused. */
const overGraphQL = (result: ExecutionResult) => result.errors?.[0]?.extensions?.authCode ?? null;
const overHttp = async (response: Response) =>
  response.status === 403 ? ((await response.json()) as { code: string }).code : null;

const CALLS: Array<[name: string, path: string, body: Record<string, unknown>, arg: string]> = [
  ['signInMagicLink', '/sign-in/magic-link', { email: 'a@example.com' }, 'callbackURL'],
  ['signInMagicLink', '/sign-in/magic-link', { email: 'a@example.com' }, 'errorCallbackURL'],
  ['signInMagicLink', '/sign-in/magic-link', { email: 'a@example.com' }, 'newUserCallbackURL'],
  ['signInSocial', '/sign-in/social', { provider: 'github' }, 'callbackURL'],
  ['signInSocial', '/sign-in/social', { provider: 'github' }, 'errorCallbackURL'],
  ['signInSocial', '/sign-in/social', { provider: 'github' }, 'newUserCallbackURL'],
  ['signInEmail', '/sign-in/email', { email: 'a@example.com', password: PASSWORD }, 'callbackURL'],
  ['signUpEmail', '/sign-up/email', { email: 'b@example.com', password: PASSWORD, name: 'B' }, 'callbackURL'],
  ['sendVerificationEmail', '/send-verification-email', { email: 'a@example.com' }, 'callbackURL'],
  ['requestPasswordReset', '/request-password-reset', { email: 'a@example.com' }, 'redirectTo'],
];

describe('where a call redirects to', () => {
  it.each(CALLS)('%s (%s) is refused an untrusted one, as over HTTP: %j %s', async (name, path, body, arg) => {
    for (const url of [UNTRUSTED, '//untrusted.example.net', `${ORIGIN}.untrusted.example.net/`]) {
      const { run, http } = await setup();
      const code = await overHttp(await http(path, { ...body, [arg]: url }));
      expect(code).toMatch(/^INVALID_/);
      expect(overGraphQL(await run(name, { ...body, [arg]: url }))).toBe(code);
    }
  });

  const CONFIGS: Array<[label: string, options: Options]> = [
    ['a fixed baseURL', {}],
    ['a dynamic baseURL', { baseURL: { allowedHosts: ['app.example.com'] } }],
    ['trustedOrigins as a list', { baseURL: 'https://api.example.com', trustedOrigins: [ORIGIN] }],
    [
      'trustedOrigins as a function of the request',
      {
        baseURL: 'https://api.example.com',
        trustedOrigins: (request) => (request?.headers.get('host') === 'app.example.com' ? [ORIGIN] : []),
      },
    ],
    [
      'a dynamic baseURL and trustedOrigins as a function',
      {
        baseURL: { allowedHosts: ['app.example.com'] },
        trustedOrigins: (request) => (request ? ['https://other.example.com'] : []),
      },
    ],
  ];
  it.each(CONFIGS)('accepts a trusted one and refuses another with %s, as over HTTP', async (_label, options) => {
    const path = '/sign-in/magic-link';
    for (const url of ['/home', `${ORIGIN}/home`]) {
      const { run, http } = await setup(options);
      const body = { email: 'a@example.com', callbackURL: url };
      expect((await http(path, body)).status).toBe(200);
      expect((await run('signInMagicLink', body)).errors).toBeUndefined();
    }
    const { run, http } = await setup(options);
    const body = { email: 'a@example.com', callbackURL: UNTRUSTED };
    expect(await overHttp(await http(path, body))).toBe('INVALID_CALLBACK_URL');
    expect(overGraphQL(await run('signInMagicLink', body))).toBe('INVALID_CALLBACK_URL');
  });

  it('accepts one the request makes trusted, and not for the next request', async () => {
    const { run } = await setup({
      baseURL: 'https://api.example.com',
      trustedOrigins: (request) => (request?.headers.get('x-tenant') === 'one' ? ['https://one.example.com'] : []),
    });
    const body = { email: 'a@example.com', callbackURL: 'https://one.example.com/home' };
    expect((await run('signInMagicLink', body, { 'x-tenant': 'one' })).errors).toBeUndefined();
    expect(overGraphQL(await run('signInMagicLink', body))).toBe('INVALID_CALLBACK_URL');
  });

  it.each([
    ['a fixed baseURL', {}],
    ['a dynamic baseURL', { baseURL: { allowedHosts: ['app.example.com'] } }],
  ] satisfies Array<[string, Options]>)('is not checked where the config says so, with %s', async (_label, options) => {
    // better-auth takes a list of paths here too, which its options type leaves out.
    const paths = ['/sign-in/magic-link'] as unknown as boolean;
    for (const disableOriginCheck of [true, paths]) {
      const { run, http } = await setup({ ...options, advanced: { disableOriginCheck } });
      const body = { email: 'a@example.com', callbackURL: UNTRUSTED };
      expect((await http('/sign-in/magic-link', body)).status).toBe(200);
      expect((await run('signInMagicLink', body)).errors).toBeUndefined();
    }
  });

  it('is checked after `around`, which may set it', async () => {
    const { auth } = await setup();
    const built = betterAuthGraphQL(auth, {
      headers: () => new Headers(),
      operations: {
        signInMagicLink: {
          omitArgs: ['callbackURL'],
          around: (call, next) => {
            call.body.callbackURL = '/set-by-the-host';
            return next();
          },
        },
      },
    });
    const schema = applyBetterAuthGraphQL(buildSchema('type Query { ping: Boolean }'), built);
    const source = 'mutation { signInMagicLink(email: "a@example.com") { status } }';
    expect(await graphql({ schema, source })).toEqual({ data: { signInMagicLink: { status: true } } });
  });

  it('does not make a cookie call that names none need an origin', async () => {
    const { auth, run } = await setup();
    const { headers } = await auth.api.signUpEmail({
      body: { email: 'a@example.com', password: PASSWORD, name: 'A' },
      asResponse: true,
    });
    const cookie = (headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    expect((await run('updateUser', { name: 'B' }, { cookie })).errors).toBeUndefined();
  });
});

describe('a dynamic baseURL without a protocol', () => {
  it.each([
    ['app.example.com', 'https'],
    ['localhost:3000', 'http'],
    ['127.0.0.1:3000', 'http'],
    ['[::1]:3000', 'http'],
    ['tenant.localhost:3000', 'http'],
    ['localhost.example.com', 'https'],
  ])('makes the links for %s start with %s, as over HTTP', async (host, scheme) => {
    const { run, http, sent } = await setup({ baseURL: { allowedHosts: [host] } }, `${scheme}://${host}`);
    const body = { email: 'a@example.com' };
    expect((await http('/sign-in/magic-link', body)).status).toBe(200);
    expect((await run('signInMagicLink', body)).errors).toBeUndefined();
    expect(sent.map((url) => new URL(url).origin)).toEqual([`${scheme}://${host}`, `${scheme}://${host}`]);
  });

  it.each(['http', 'https'] as const)('leaves a protocol of %s to it', async (protocol) => {
    const { run, sent } = await setup({ baseURL: { allowedHosts: ['app.example.com'], protocol } });
    expect((await run('signInMagicLink', { email: 'a@example.com' })).errors).toBeUndefined();
    expect(new URL(sent[0] ?? '').protocol).toBe(`${protocol}:`);
  });

  it('does not let a caller choose one with its own origin', async () => {
    const { run, sent } = await setup({ baseURL: { allowedHosts: ['app.example.com'] } });
    await run('signInMagicLink', { email: 'a@example.com' }, { referer: 'http://app.example.com/' });
    await run('signInMagicLink', { email: 'a@example.com' }, { 'x-forwarded-proto': 'http' });
    expect(sent.filter((url) => !url.startsWith('https://'))).toEqual([]);
  });
});

describe('disabledPaths', () => {
  const SIGN_UP = { email: 'b@example.com', password: PASSWORD, name: 'B' };

  it('leaves the operation out, as over HTTP', async () => {
    const { built, run, http } = await setup({ disabledPaths: ['/sign-up/email'] });
    expect((await http('/sign-up/email', SIGN_UP)).status).toBe(404);
    expect((await run('signUpEmail', SIGN_UP)).errors?.[0]?.message).toMatch(/Cannot query field/);
    expect(built.operations.map((operation) => operation.name)).not.toContain('signUpEmail');
    expect(built.operations.map((operation) => operation.name)).toContain('signInEmail');
  });

  it("refuses it when only the request's own instance disables it, as over HTTP", async () => {
    const open = await setup();
    const closed = await setup({ disabledPaths: ['/sign-up/email'] });
    const built = betterAuthGraphQL(open.auth, { headers: () => new Headers(), auth: () => closed.auth });
    const schema = applyBetterAuthGraphQL(buildSchema('type Query { ping: Boolean }'), built);
    const source = `mutation { signUpEmail(email: "b@example.com", password: "${PASSWORD}", name: "B") { __typename } }`;
    const result = await graphql({ schema, source });
    expect(result.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
  });

  it('refuses it when a plugin disables it, as over HTTP', async () => {
    const plugin = { id: 'closes-sign-up', init: () => ({ options: { disabledPaths: ['/sign-up/email'] } }) };
    const { run, http } = await setup({ plugins: [plugin] });
    expect((await http('/sign-up/email', SIGN_UP)).status).toBe(404);
    expect((await run('signUpEmail', SIGN_UP)).errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
  });
});
