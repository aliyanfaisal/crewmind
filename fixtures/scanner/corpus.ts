// Scanner corpus (PLAN §8 M3). Every secret here is fake and assembled at run time, so
// no scanner (ours, or GitHub push protection) flags this file itself.

export interface Positive {
  rule: string;
  /** The exact substring the scanner must report. */
  secret: string;
  text: string;
}

const ALNUM = 'aB3dE5fG7hJ9kL2mN4pQ6rS8tU1vW0xYzC';
const UPPER = 'Q7W3E9R2T5Y8P4K6M2N7B3V9';
const HEX = '9f3a7c1e5b8d2046a1c9e7f3b5d80264';

/** `n` characters cycled from `alphabet`, starting at `seed`. */
function chars(alphabet: string, n: number, seed: number): string {
  return Array.from({ length: n }, (_, i) => alphabet[(i * 7 + seed) % alphabet.length]).join('');
}
const a = (n: number, seed: number) => chars(ALNUM, n, seed);

const TEMPLATES = [
  (s: string) => `We rotated ${s} after the incident.`,
  (s: string) => `Deploy uses "${s}" for now, move it to the vault.`,
  (s: string) => `line one\n${s}\nline three`,
  (s: string) => `key: \`${s}\`, set on the CI runner`,
];

const MAKERS: Record<string, (seed: number) => string> = {
  'aws-access-key': (s) => `AKIA${chars(UPPER, 16, s)}`,
  'github-token': (s) => `ghp_${a(36, s)}`,
  'github-fine-grained-token': (s) => `github_pat_${a(22, s)}_${a(59, s + 1)}`,
  'gitlab-token': (s) => `glpat-${a(20, s)}`,
  'slack-token': (s) => `xoxb-${chars('0123456789', 12, s)}-${a(24, s)}`,
  'slack-webhook': (s) =>
    `https://hooks.slack.com/services/T${chars(UPPER, 8, s)}/B${chars(UPPER, 8, s + 1)}/${a(24, s)}`,
  'stripe-key': (s) => `sk_live_${a(24, s)}`,
  'google-api-key': (s) => `AIza${a(35, s)}`,
  'anthropic-key': (s) => `sk-ant-api03-${a(40, s)}`,
  'openai-key': (s) => `sk-proj-${a(48, s)}`,
  'npm-token': (s) => `npm_${a(36, s)}`,
  'sendgrid-key': (s) => `SG.${a(22, s)}.${a(43, s + 1)}`,
  'age-secret-key': (s) => `AGE-SECRET-KEY-1${chars(UPPER, 58, s)}`,
  'private-key': (s) => {
    const label = `${['RSA ', 'EC ', 'OPENSSH ', ''][s % 4]}PRIVATE KEY`;
    return `-----BEGIN ${label}-----\n${a(64, s)}\n${a(64, s + 1)}\n-----END ${label}-----`;
  },
  jwt: (s) => {
    const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    return `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: `user-${s}` })}.${a(43, s)}`;
  },
  'url-credentials': (s) => `${['pass', 'hunter', 'x9!q'][s % 3]}${a(8, s)}`,
  'high-entropy': (s) => a(32 + (s % 3), s),
  email: (s) =>
    `${['jane.doe', 'ops+ci', 'a_khan'][s % 3]}@${['acme.io', 'mail.example.co.uk'][s % 2]}`,
  phone: (s) =>
    [`+1 415 555 01${30 + s}`, `+92 300 12345${10 + s}`, `(415) 555-02${30 + s}`][s % 3] as string,
};

/** Text around the match, for rules that only fire in a particular position. */
const WRAP: Record<string, (s: string) => string> = {
  'url-credentials': (s) => `DATABASE_URL is postgres://app:${s}@db.internal:5432/orders`,
};

export const POSITIVES: Positive[] = Object.entries(MAKERS).flatMap(([rule, make]) =>
  [0, 1, 2, 3, 4, 5].map((seed) => {
    const secret = make(seed);
    const wrap = WRAP[rule] ?? (TEMPLATES[seed % TEMPLATES.length] as (s: string) => string);
    return { rule, secret, text: wrap(secret) };
  }),
);

const PLAIN = [
  'Use advisory locks for the job queue because the table is tiny.',
  'We chose offset pagination since the admin table never exceeds 500 rows.',
  'The payments module must stay synchronous: the provider rejects parallel calls.',
  'Auth moved from cookies to bearer tokens on feat/auth-bearer.',
  'Do not upgrade to Node 24 yet, the CI images are still on 22.13.',
  'Rate limit is 100 requests per minute, raise it only with the client.',
  'The password reset flow expires links after 3600 seconds.',
  'Set STRIPE_SECRET_KEY in the environment, never in the repo.',
  'Tokens start with sk_live_ in production and sk_test_ in staging.',
  'AWS credentials come from the instance role, so no AKIA keys are needed.',
  'The PEM file lives in the vault; its header says BEGIN PRIVATE KEY.',
  'Connect with postgres://localhost:5432/orders during development.',
  'Format is postgres://user:password@host/db, filled in by the deploy script.',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the placeholder is the test case
  'Use postgres://app:${DB_PASSWORD}@db/orders so the value stays in env.',
  'Clone with git@github.com:acme/api.git over SSH.',
  'Install @crewmind/core and @types/node before building.',
  'Pinned react@18.3.1 and typescript@5.6.2 because of the plugin.',
  'Decorators like @Injectable() are banned in the core package.',
];

const IDENTIFIERS = [
  `Introduced in commit ${HEX}${HEX.slice(0, 8)}.`,
  `The sha256 of the fixture is ${HEX}${HEX}.`,
  'Request id 550e8400-e29b-41d4-a716-446655440000 shows the race.',
  'Superseded by 01M92XQAHZWJFA8E6BEV9SSBZW last week.',
  'Project p_01M92XQA393GFG0GNXVKZZXD98 is the test one.',
  'See packages/cli/src/commands/reindex.ts for the retry loop.',
  'The function is called getUserSubscriptionStatusFromCache2.',
  'Branch feat/m3-scanner-v2-redaction holds the unfinished work.',
  'Class AbstractSingletonProxyFactoryBean is not ours to change.',
  'Env var NEXT_PUBLIC_SUPABASE_ANON_KEY_V2 is read at build time.',
  'Docs: https://docs.example.com/guides/authentication/oauth2-device-flow',
  'Integrity is sha512 in the lockfile, do not edit it by hand.',
];

const NUMBERS = [
  'Released 2026-12-05 and again on 2026-12-19 at 01:46:57.',
  'Server listens on 127.0.0.1:8080, the proxy on 10.0.12.254.',
  'Version 1.2.3-beta.4 broke the build, 1.2.2 is fine.',
  'Max upload is 10485760 bytes (10 MiB).',
  'Order numbers look like 2026-000123-45.',
  'Unix time 1766102400 marks the cutover.',
  'Ports 3000-3010 are reserved for preview builds.',
  'The invoice total was 1 250 000.00 PKR in the test data.',
];

const SUFFIXES = ['', ' Agreed on the call.', ' Revisit next sprint.'];

export const NEGATIVES: string[] = [...PLAIN, ...IDENTIFIERS, ...NUMBERS].flatMap((t) =>
  SUFFIXES.map((s) => `${t}${s}`),
);
