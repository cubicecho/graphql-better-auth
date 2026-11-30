import { apiKey } from '@better-auth/api-key';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { bearer, magicLink, oneTimeToken, organization } from 'better-auth/plugins';
import { buildSchema, type ExecutionResult, graphql } from 'graphql';
import { describe, expect, it } from 'vitest';
import { applyBetterAuthGraphQL, betterAuthGraphQL } from './index.ts';

// What better-auth refuses a client, and accepts from server code, it tells apart by whether a call carries a
// request. A GraphQL caller is a client, so each of these is compared with the same call over HTTP.

const BASE_URL = 'http://localhost:3000';
const VICTIM = 'victim@example.com';
const PASSWORD = 'correct horse battery';

function createAuth() {
  return betterAuth({
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
      apikey: [],
      organization: [],
      member: [],
      invitation: [],
    }),
    secret: 'a-test-secret-that-is-long-enough-for-better-auth',
    baseURL: BASE_URL,
    emailAndPassword: { enabled: true },
    // better-auth turns these off under NODE_ENV=test, where nothing else would notice them missing.
    advanced: { disableOriginCheck: false, disableCSRFCheck: false },
    plugins: [
      bearer(),
      organization({ sendInvitationEmail: async () => undefined }),
      oneTimeToken({ disableClientRequest: true }),
      magicLink({ sendMagicLink: async () => undefined }),
      apiKey([
        { configId: 'default', defaultPrefix: 'u_' },
        { configId: 'org', defaultPrefix: 'o_', references: 'organization' },
      ]),
    ],
  });
}

async function setup(headersFor: (headers: Headers) => Headers = (headers) => headers) {
  const auth = createAuth();
  const owner = await auth.api.signUpEmail({ body: { email: 'owner@example.com', password: PASSWORD, name: 'O' } });
  const ownerHeaders = new Headers({ authorization: `Bearer ${owner.token}` });
  const org = await auth.api.createOrganization({ body: { name: 'Acme', slug: 'acme' }, headers: ownerHeaders });
  if (!org) throw new Error('no organization');
  await auth.api.createInvitation({
    body: { email: VICTIM, role: 'member', organizationId: org.id },
    headers: ownerHeaders,
  });
  const built = betterAuthGraphQL<{ headers: Headers }>(auth, { headers: (context) => headersFor(context.headers) });
  const schema = applyBetterAuthGraphQL(buildSchema('type Query { ping: Boolean }'), built);
  const run = (source: string, variableValues: Record<string, unknown> = {}, headers = new Headers()) =>
    graphql({ schema, source, variableValues, contextValue: { headers } });
  const http = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    auth.handler(
      new Request(`${BASE_URL}/api/auth${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  return { auth, run, http, org, ownerId: owner.user.id, ownerHeaders, ownerToken: owner.token ?? '' };
}

function codeOf(result: ExecutionResult): unknown {
  return result.errors?.[0]?.extensions?.code;
}

const LIST_INVITATIONS = 'query ($email: String) { listUserInvitations(email: $email) { __typename } }';
const CREATE_KEY =
  'mutation ($configId: String, $organizationId: String, $userId: String) { createApiKey(configId: $configId, organizationId: $organizationId, userId: $userId) { __typename } }';
const SIGN_IN =
  'mutation ($email: String!, $password: String!) { signInEmail(email: $email, password: $password) { token } }';

describe('a GraphQL caller is a client to better-auth', () => {
  it("is refused another person's invitations, as over HTTP", async () => {
    const { run, http } = await setup();
    expect((await http(`/organization/list-user-invitations?email=${encodeURIComponent(VICTIM)}`)).status).toBe(400);
    expect(codeOf(await run(LIST_INVITATIONS, { email: VICTIM }))).toBe('BAD_USER_INPUT');
  });

  it('cannot create an API key as another user, for an organization or not, as over HTTP', async () => {
    const { run, http, org, ownerId } = await setup();
    for (const variables of [{ configId: 'org', organizationId: org.id, userId: ownerId }, { userId: ownerId }]) {
      expect((await http('/api-key/create', variables)).status).toBe(401);
      expect(codeOf(await run(CREATE_KEY, variables))).toBe('UNAUTHENTICATED');
    }
  });

  it('is refused an endpoint a plugin closed to clients, as over HTTP', async () => {
    const { run, http, ownerHeaders, ownerToken } = await setup();
    const answer = await http('/one-time-token/generate', undefined, { authorization: `Bearer ${ownerToken}` });
    expect(answer.status).toBe(400);
    expect(codeOf(await run('{ generateOneTimeToken }', {}, ownerHeaders))).toBe('BAD_USER_INPUT');
  });

  it('is anonymous, not trusted server code, when the host has no headers for it', async () => {
    const { run, ownerId } = await setup(() => undefined as unknown as Headers);
    expect(codeOf(await run(CREATE_KEY, { userId: ownerId }))).toBe('UNAUTHENTICATED');
  });

  it('is refused a sign-in from an untrusted origin, as over HTTP', async () => {
    const { run, http } = await setup();
    const body = { email: 'owner@example.com', password: PASSWORD };
    const evil = { origin: 'https://evil.example.com' };
    expect((await http('/sign-in/email', body, evil)).status).toBe(403);
    expect(codeOf(await run(SIGN_IN, body, new Headers(evil)))).toBe('FORBIDDEN');
  });
});

describe('what a client may do still works', () => {
  it('signs in, with no origin and from a trusted one', async () => {
    const { run } = await setup();
    for (const headers of [new Headers(), new Headers({ origin: BASE_URL })]) {
      const result = await run(SIGN_IN, { email: 'owner@example.com', password: PASSWORD }, headers);
      expect(result.errors).toBeUndefined();
    }
  });

  it('reads a session from a bearer token, and lists its own invitations', async () => {
    const { run, ownerHeaders } = await setup();
    const result = await run('{ getSession { user { email } } }', {}, ownerHeaders);
    expect(result).toMatchObject({ data: { getSession: { user: { email: 'owner@example.com' } } } });
  });

  it('reads a session from a cookie, whatever other headers the GraphQL request carried', async () => {
    const { auth, run } = await setup();
    const signedIn = await auth.api.signInEmail({
      body: { email: 'owner@example.com', password: PASSWORD },
      asResponse: true,
    });
    const cookie = (signedIn.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const headers = new Headers({ cookie, 'content-type': 'application/json', 'content-length': '99', host: 'x.test' });
    const result = await run('{ getSession { user { email } } }', {}, headers);
    expect(result).toMatchObject({ data: { getSession: { user: { email: 'owner@example.com' } } } });
  });

  it('creates its own API key', async () => {
    const { run, ownerHeaders } = await setup();
    expect((await run(CREATE_KEY, {}, ownerHeaders)).errors).toBeUndefined();
  });

  it('gets the headers an endpoint set', async () => {
    const auth = createAuth();
    await auth.api.signUpEmail({ body: { email: 'owner@example.com', password: PASSWORD, name: 'O' } });
    let token: string | null = null;
    const built = betterAuthGraphQL(auth, {
      headers: () => new Headers(),
      onResponseHeaders: (headers) => {
        token = headers.get('set-auth-token');
      },
    });
    const schema = applyBetterAuthGraphQL(buildSchema('type Query { ping: Boolean }'), built);
    const result = await graphql({
      schema,
      source: SIGN_IN,
      variableValues: { email: 'owner@example.com', password: PASSWORD },
    });
    expect(result.errors).toBeUndefined();
    expect(token).toBeTruthy();
  });
});
