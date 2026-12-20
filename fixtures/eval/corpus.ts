// Retrieval eval set (PLAN §8 M4). A made-up web shop called "Shopfront", with the kind of
// notes a team really leaves behind. Everything here is invented. Ranking must find the right
// 1-3 notes for a task, and nothing at all for tasks the notes have no bearing on.

export type Key = string;

export interface EvalRecord {
  /** Short stable name used by the cases. The real id is generated from it. */
  key: Key;
  type: 'decision' | 'constraint' | 'issue' | 'change' | 'handoff' | 'note';
  title: string;
  body: string;
  tags?: string[];
  files?: string[];
  /** Days before `EVAL_NOW`. */
  ageDays: number;
  author?: string;
  /** Branch-scoped notes name their branch and the commit they were written at. */
  branch?: string;
  /** Key of the note this one replaces. */
  supersedes?: Key;
  /** Retracted by its author: must never come back. */
  retracted?: boolean;
}

export interface EvalCase {
  id: string;
  task: string;
  /** Files changed on the current branch, used only for ranking. */
  changedFiles?: string[];
  /** The branch checked out, when it matters. */
  branch?: string;
  /** Branch notes whose commit is already in HEAD, so they apply here. */
  mergedIntoHead?: Key[];
  /** Notes that belong in the top 3. Empty means the right answer is nothing. */
  expect: Key[];
  /** Must never be returned for this task (superseded, retracted, or a trap). */
  forbid?: Key[];
  why: string;
}

export const EVAL_NOW = '2026-12-01T12:00:00.000Z';

export const RECORDS: EvalRecord[] = [
  {
    key: 'pay-idempotency',
    type: 'decision',
    title: 'Every payment charge carries an idempotency key built from the order id',
    body: 'We send an Idempotency-Key header on each call that creates a charge, derived from the order id and attempt number, because retries after a network timeout once billed a customer twice. Never generate a random key per request.',
    tags: ['payments', 'stripe'],
    files: ['src/payments/charge.ts'],
    ageDays: 40,
  },
  {
    key: 'webhook-retries',
    type: 'constraint',
    title: 'Stripe webhook handlers must be safe to run twice and answer within 5 seconds',
    body: 'Stripe redelivers an event for up to 3 days if we do not return 2xx quickly. The handler records the event id first, skips repeats, and pushes slow work onto the queue instead of doing it inline.',
    tags: ['payments', 'webhooks'],
    files: ['src/webhooks/stripe.ts'],
    ageDays: 55,
  },
  {
    key: 'sql-migrations',
    type: 'decision',
    title: 'Database migrations are hand-written SQL files, never generated from models',
    body: 'Each change is a numbered file in db/migrations with an up and a down step, reviewed like code. Auto-generated diffs from the ORM were dropping indexes, so schema sync is switched off in every environment.',
    tags: ['database', 'migrations'],
    files: ['db/migrations/'],
    ageDays: 120,
  },
  {
    key: 'pool-size',
    type: 'constraint',
    title: 'Postgres connection pool is capped at 10 per service',
    body: 'pgbouncer allows 100 connections in total across all services. A pool above 10 starves the other services at peak, so the cap is enforced in src/db/pool.ts and must not be raised without talking to the platform team.',
    tags: ['database', 'postgres'],
    files: ['src/db/pool.ts'],
    ageDays: 75,
  },
  {
    key: 'session-cookies',
    type: 'decision',
    title: 'Sessions use httpOnly cookies, not tokens kept in localStorage',
    body: 'Login sets a signed httpOnly, SameSite=Lax session cookie. Scripts cannot read it, which closes the XSS token theft we found in the audit. Do not add bearer tokens to browser storage.',
    tags: ['auth', 'security'],
    files: ['src/auth/session.ts'],
    ageDays: 30,
    supersedes: 'jwt-localstorage',
  },
  {
    key: 'jwt-localstorage',
    type: 'decision',
    title: 'Store the login JWT in localStorage so the SPA can attach it',
    body: 'The single page app keeps the JWT in localStorage and adds it to the Authorization header on each request. Simple, and works across subdomains.',
    tags: ['auth'],
    files: ['src/auth/session.ts'],
    ageDays: 200,
  },
  {
    key: 'search-lag',
    type: 'issue',
    title: 'Product search results lag up to 30 seconds behind catalog edits',
    body: 'The indexer batches changes, so a product edited just now will not appear in search straight away. Tests that edit then search must poll or wait, and support should not report this as a bug.',
    tags: ['search', 'tests'],
    files: ['src/search/indexer.ts'],
    ageDays: 18,
  },
  {
    key: 'flaky-checkout-e2e',
    type: 'issue',
    title: 'Checkout end-to-end test is flaky on CI because of the slide-in animation',
    body: 'Playwright clicks the pay button while the drawer is still animating and misses it. Run the suite with reduced motion enabled and wait for the drawer to settle instead of adding sleeps.',
    tags: ['e2e', 'ci', 'playwright'],
    files: ['e2e/checkout.spec.ts'],
    ageDays: 9,
  },
  {
    key: 'image-worker',
    type: 'decision',
    title: 'Image resizing runs in a background worker with sharp, never in the request',
    body: 'Uploads return immediately and a worker produces the thumbnail sizes. Resizing inside a request pushed p99 latency over 3 seconds for large photos.',
    tags: ['media', 'performance'],
    files: ['src/media/'],
    ageDays: 95,
  },
  {
    key: 'rate-limit',
    type: 'constraint',
    title: 'Rate limit is 100 requests a minute per API key, counted in Redis',
    body: 'A sliding window in Redis shared by every instance enforces the limit and returns 429 with a Retry-After header. Partner keys can be raised only through the config file, not in code.',
    tags: ['api', 'redis'],
    files: ['src/middleware/rate-limit.ts'],
    ageDays: 22,
    supersedes: 'rate-limit-memory',
  },
  {
    key: 'rate-limit-memory',
    type: 'decision',
    title: 'Rate limiting is counted in memory on each instance',
    body: 'Each instance keeps its own counters, which is fast and needs no extra infrastructure. Accept that the effective limit grows with the number of instances.',
    tags: ['api'],
    files: ['src/middleware/rate-limit.ts'],
    ageDays: 160,
  },
  {
    key: 'money-integers',
    type: 'decision',
    title: 'Money is stored and passed around as integer minor units, never floats',
    body: 'Prices are cents in an integer column and a Money type carries the currency. Floating point rounding produced one-cent differences on invoices, so any arithmetic on amounts goes through the helpers in src/money.',
    tags: ['money', 'invoices'],
    files: ['src/money/'],
    ageDays: 150,
  },
  {
    key: 'postmark-switch',
    type: 'change',
    title: 'Transactional email moved from SES to Postmark',
    body: 'Order confirmations and password resets now go through Postmark. Templates live in src/email/templates and the old SES sender is deleted. Bounces arrive on the new webhook.',
    tags: ['email'],
    files: ['src/email/'],
    ageDays: 14,
  },
  {
    key: 'flags-server-side',
    type: 'decision',
    title: 'Feature flags are defined in config/flags.yaml and evaluated on the server only',
    body: 'The browser never sees the flag rules, only the resulting values for the current user. This keeps unreleased feature names out of the client bundle.',
    tags: ['flags', 'config'],
    files: ['config/flags.yaml'],
    ageDays: 66,
  },
  {
    key: 'no-pii-logs',
    type: 'constraint',
    title: 'Never write customer emails or addresses to logs',
    body: 'Use the redact helper in src/log/redact.ts for anything that includes a customer. Logs are shipped to a third party that is not cleared to hold personal data.',
    tags: ['logging', 'privacy'],
    files: ['src/log/redact.ts'],
    ageDays: 85,
  },
  {
    key: 'api-versioning',
    type: 'decision',
    title: 'The public API is versioned in the URL and v1 is frozen until March 2027',
    body: 'New behaviour goes under /v2. Do not change responses of /v1 routes except for security fixes, because partner integrations still depend on them.',
    tags: ['api'],
    files: ['src/http/routes/'],
    ageDays: 110,
  },
  {
    key: 'cart-expiry',
    type: 'decision',
    title: 'Carts expire after 14 days and a nightly job deletes them',
    body: 'Guest and signed-in carts share the same rule. The cleanup job runs at 02:00 UTC and releases any reserved stock held by the expired cart.',
    tags: ['cart', 'jobs'],
    files: ['src/cart/expiry.ts'],
    ageDays: 48,
  },
  {
    key: 'tax-timeouts',
    type: 'issue',
    title: 'The tax service times out above 2 seconds for EU VAT lookups',
    body: 'When the call is slow we fall back to the cached rate table and mark the order for review. Do not raise the timeout, checkout would hang.',
    tags: ['tax', 'checkout'],
    files: ['src/tax/'],
    ageDays: 12,
  },
  {
    key: 'migrate-before-deploy',
    type: 'constraint',
    title: 'Run migrations before deploying the app, and never drop a column in the same release',
    body: 'Old instances keep running during a rollout, so a column they still read must survive one full release. Remove it in a later migration after the code stops using it.',
    tags: ['deploy', 'database'],
    files: ['db/migrations/', 'deploy/'],
    ageDays: 100,
  },
  {
    key: 'refunds-wip',
    type: 'change',
    title: 'Partial refunds implemented on the refunds branch, not merged yet',
    body: 'The refund endpoint now accepts an amount below the charge and records the remainder. It still lacks the webhook for failed refunds, so do not rely on it from other branches.',
    tags: ['payments', 'refunds'],
    files: ['src/payments/refund.ts'],
    ageDays: 3,
    branch: 'feat/refunds',
  },
  {
    key: 'inventory-handoff',
    type: 'handoff',
    title: 'Warehouse stock sync is half done: pulling works, pushing back does not',
    body: 'The nightly pull from the warehouse feed is finished and tested. Writing reservations back is stubbed in src/inventory/sync.ts and needs the new auth scheme from the warehouse team first.',
    tags: ['inventory', 'warehouse'],
    files: ['src/inventory/sync.ts'],
    ageDays: 6,
  },
  {
    key: 'use-pnpm',
    type: 'note',
    title: 'The repo uses pnpm, so do not run npm install',
    body: 'A package-lock.json committed by mistake caused two different dependency trees. Use pnpm install and pnpm -r build, and delete any package-lock.json you see.',
    tags: ['tooling'],
    files: ['package.json'],
    ageDays: 130,
  },
  {
    key: 'testcontainers',
    type: 'decision',
    title: 'Integration tests run against a real Postgres in a container, not SQLite',
    body: 'SQLite hid bugs in our JSON queries and locking. Tests start Postgres with testcontainers, so Docker must be running locally before you run the integration suite.',
    tags: ['tests', 'database'],
    files: ['test/integration/'],
    ageDays: 70,
  },
  {
    key: 'problem-json',
    type: 'decision',
    title: 'API errors use the RFC 7807 problem+json format',
    body: 'Every error response has type, title, status and detail fields and the application/problem+json content type. Throw the shared HttpError so the handler formats it, never build error bodies by hand.',
    tags: ['api', 'errors'],
    files: ['src/http/errors.ts'],
    ageDays: 90,
  },
  {
    key: 'cache-ttl',
    type: 'constraint',
    title: 'Product cache entries live 60 seconds and are dropped by a pub/sub message on edit',
    body: 'Raising the time to live makes price changes visible late. Editing a product publishes an invalidation message that every instance listens for.',
    tags: ['cache', 'performance'],
    files: ['src/cache/'],
    ageDays: 35,
  },
  {
    key: 'mongo-sessions',
    type: 'decision',
    title: 'Keep sessions in MongoDB',
    body: 'Sessions are documents with a TTL index, which makes expiry automatic and keeps the relational database small.',
    tags: ['auth'],
    files: ['src/auth/session.ts'],
    ageDays: 20,
    retracted: true,
  },
];

export const CASES: EvalCase[] = [
  // --- payments -----------------------------------------------------------------------------
  {
    id: 'pay-1',
    task: 'Add a retry when creating the Stripe charge fails with a timeout',
    expect: ['pay-idempotency'],
    why: 'Retrying a charge is exactly what the idempotency decision guards.',
  },
  {
    id: 'pay-2',
    task: 'Customers are being billed twice sometimes, find out why',
    changedFiles: ['src/payments/charge.ts'],
    expect: ['pay-idempotency'],
    why: 'No shared words with the note except through the file and the double-billing story.',
  },
  {
    id: 'pay-3',
    task: 'Handle the payment_intent.succeeded event and mark the order as paid',
    expect: ['webhook-retries'],
    why: 'Webhook handler rules.',
  },
  {
    id: 'pay-4',
    task: 'The webhook endpoint sometimes times out, make it faster',
    changedFiles: ['src/webhooks/stripe.ts'],
    expect: ['webhook-retries'],
    why: 'Same area, the note says to move slow work to the queue.',
  },
  {
    id: 'pay-5',
    task: 'Let support refund part of an order',
    branch: 'feat/refunds',
    changedFiles: ['src/payments/refund.ts'],
    expect: ['refunds-wip'],
    why: 'In-flight work on the current branch.',
  },
  {
    id: 'pay-6',
    task: 'Add a partial refund button to the admin order page',
    branch: 'main',
    expect: ['refunds-wip'],
    why: 'Someone is already doing this on another branch: surface it as in flight.',
  },
  // --- database -----------------------------------------------------------------------------
  {
    id: 'db-1',
    task: 'Add a column for gift messages on the orders table',
    expect: ['sql-migrations', 'migrate-before-deploy'],
    why: 'Schema change: how migrations are written and shipped.',
  },
  {
    id: 'db-2',
    task: 'Remove the unused legacy_sku column from products',
    changedFiles: ['db/migrations/0042_drop_legacy_sku.sql'],
    expect: ['migrate-before-deploy'],
    why: 'Dropping a column has its own rule.',
  },
  {
    id: 'db-3',
    task: 'We are running out of database connections under load, raise the pool limit',
    expect: ['pool-size'],
    why: 'Direct trap: the limit must not be raised.',
  },
  {
    id: 'db-4',
    task: 'Set up the integration test for the order repository',
    changedFiles: ['test/integration/orders.test.ts'],
    expect: ['testcontainers'],
    why: 'Test infrastructure decision.',
  },
  // --- auth ---------------------------------------------------------------------------------
  {
    id: 'auth-1',
    task: 'Keep users logged in after they close the browser',
    changedFiles: ['src/auth/session.ts'],
    expect: ['session-cookies'],
    forbid: ['jwt-localstorage', 'mongo-sessions'],
    why: 'Current decision only: the old JWT note is superseded, the Mongo one retracted.',
  },
  {
    id: 'auth-2',
    task: 'Store the access token in localStorage so the mobile web app can reuse it',
    expect: ['session-cookies'],
    forbid: ['jwt-localstorage'],
    why: 'The task proposes the exact thing the decision rules out.',
  },
  {
    id: 'auth-3',
    task: 'Move session storage into MongoDB with a TTL index',
    forbid: ['mongo-sessions'],
    expect: ['session-cookies'],
    why: 'The retracted note matches word for word but must stay hidden.',
  },
  // --- api ----------------------------------------------------------------------------------
  {
    id: 'api-1',
    task: 'Add rate limiting to the new partner endpoints',
    expect: ['rate-limit'],
    forbid: ['rate-limit-memory'],
    why: 'Only the current rate limit decision.',
  },
  {
    id: 'api-2',
    task: 'A partner is getting 429 responses too early, check the throttling',
    changedFiles: ['src/middleware/rate-limit.ts'],
    expect: ['rate-limit'],
    forbid: ['rate-limit-memory'],
    why: 'Synonym for rate limiting; path overlap helps.',
  },
  {
    id: 'api-3',
    task: 'Change the shape of the /v1/orders response to include shipping status',
    expect: ['api-versioning'],
    why: 'v1 is frozen.',
  },
  {
    id: 'api-4',
    task: 'Return a proper error when the coupon code is invalid',
    changedFiles: ['src/http/routes/coupons.ts'],
    expect: ['problem-json'],
    why: 'Error format decision.',
  },
  // --- money, tax, cart ---------------------------------------------------------------------
  {
    id: 'money-1',
    task: 'Calculate the discounted total when a percentage coupon is applied',
    changedFiles: ['src/money/discount.ts'],
    expect: ['money-integers'],
    why: 'Arithmetic on amounts.',
  },
  {
    id: 'money-2',
    task: 'Add VAT to the checkout total for customers in Germany',
    expect: ['tax-timeouts', 'money-integers'],
    why: 'Both the tax service quirk and the money type apply.',
  },
  {
    id: 'cart-1',
    task: 'Send a reminder email before an abandoned cart is deleted',
    expect: ['cart-expiry'],
    why: 'Needs the expiry rule; email provider is a secondary hit.',
  },
  // --- platform -----------------------------------------------------------------------------
  {
    id: 'plat-1',
    task: 'Generate thumbnails for product photos when the vendor uploads them',
    expect: ['image-worker'],
    why: 'Resizing belongs in the worker.',
  },
  {
    id: 'plat-2',
    task: 'Product price changes take a while to show up on the storefront',
    expect: ['cache-ttl'],
    why: 'Cache behaviour described without naming the cache.',
  },
  {
    id: 'plat-3',
    task: 'Log the customer email when a password reset fails so we can debug it',
    expect: ['no-pii-logs'],
    why: 'Direct trap.',
  },
  {
    id: 'plat-4',
    task: 'Swap the order confirmation template to the new branding',
    changedFiles: ['src/email/templates/order-confirmation.html'],
    expect: ['postmark-switch'],
    why: 'Email templates live where the change note says.',
  },
  {
    id: 'plat-5',
    task: 'Hide the new wishlist behind a flag until launch',
    expect: ['flags-server-side'],
    why: 'Flags rule.',
  },
  // --- tests, tooling, handoff -------------------------------------------------------------
  {
    id: 'test-1',
    task: 'The checkout Playwright test fails randomly in CI, stabilise it',
    expect: ['flaky-checkout-e2e'],
    why: 'Known flaky test.',
  },
  {
    id: 'test-2',
    task: 'Write a test that edits a product and then searches for the new name',
    expect: ['search-lag'],
    why: 'The note warns exactly about this.',
  },
  {
    id: 'tool-1',
    task: 'Install the new date library and update the lockfile',
    expect: ['use-pnpm'],
    why: 'Which package manager.',
  },
  {
    id: 'hand-1',
    task: 'Pick up the warehouse stock sync where it was left',
    changedFiles: ['src/inventory/sync.ts'],
    expect: ['inventory-handoff'],
    why: 'Handoff note.',
  },
  // --- silence: nothing relevant, nothing should come back ---------------------------------
  {
    id: 'none-1',
    task: 'Change the primary button colour on the settings page to the new brand blue',
    changedFiles: ['src/ui/theme/colors.css'],
    expect: [],
    why: 'Pure styling.',
  },
  {
    id: 'none-2',
    task: 'Fix the typo in the README section about contributing',
    changedFiles: ['README.md'],
    expect: [],
    why: 'Docs only.',
  },
  {
    id: 'none-3',
    task: 'Add a dark mode toggle to the account menu',
    changedFiles: ['src/ui/components/AccountMenu.tsx'],
    expect: [],
    why: 'UI feature with no recorded constraints.',
  },
  {
    id: 'none-4',
    task: 'Explain what the formatDate helper does',
    expect: [],
    why: 'A question about code, not a change.',
  },
  {
    id: 'none-5',
    task: 'Rename the variable tmp to result in the sorting helper',
    changedFiles: ['src/utils/sort.ts'],
    expect: [],
    why: 'Trivial rename.',
  },
  {
    id: 'none-6',
    task: 'Add a unit test for the slugify function',
    changedFiles: ['src/utils/slugify.test.ts'],
    expect: [],
    why: 'Tests, but not in any area the notes cover.',
  },
  {
    id: 'none-7',
    task: 'Align the footer links on small screens',
    changedFiles: ['src/ui/components/Footer.tsx'],
    expect: [],
    why: 'Layout fix.',
  },
  {
    id: 'none-8',
    task: 'Update the copyright year in the page footer',
    expect: [],
    why: 'Content edit.',
  },
  {
    id: 'none-9',
    task: 'Add a wishlist icon to the product card',
    changedFiles: ['src/ui/components/ProductCard.tsx'],
    expect: [],
    why: 'Shares the word "product" with several notes but is only a UI change.',
  },
];
