import { RecipeLessonContent } from '../types';

export const RECIPE_6_4: RecipeLessonContent = {
  purposeMarkdown:
    'Protect backend routes against common web exploits: parameterized SQL, safe file-path checks, strict CORS allow-lists, CSRF tokens, and SSRF URL guards.',
  whenToUseMarkdown:
    'Apply these defenses on every API endpoint that reads user text, saves/loads files, sets cookies across domains, or fetches a user-provided webhook URL.',
  setupCommands: [
    {
      id: '6.4-cmd-1',
      label: 'Install Helmet and Zod security packages',
      command: 'npm install helmet zod',
      notes: 'Helmet adds safe HTTP security headers with zero manual setup.',
    },
  ],
  coreApisMarkdown: [
    '- Parameterized SQL (`db.query(sql, [param])`): Sends values separately from SQL text so SQL injection cannot alter the query.',
    '- `path.basename` + `path.resolve` + `startsWith(BASE_DIR + path.sep)`: Stops `../../etc/passwd` file escape tricks.',
    '- `dns.lookup` + private IP filter + `fetch(url, { redirect: "error" })`: Stops SSRF attacks from hitting local or cloud metadata servers.',
  ].join('\n'),
  workflowSteps: [
    {
      stepNumber: 1,
      title: 'Lock down CORS origins and add CSRF checks on cookie routes',
      detailMarkdown:
        'Check `Origin` against an explicit `Set` of allowed domains instead of echoing every origin, and require a custom `X-CSRF-Token` header on state-changing requests.',
    },
    {
      stepNumber: 2,
      title: 'Use parameterized SQL queries and allow-list column names',
      detailMarkdown:
        'Always pass user values via `$1, $2` placeholders and look up optional sort columns from a fixed object.',
    },
    {
      stepNumber: 3,
      title: 'Contain local file paths and block internal SSRF targets',
      detailMarkdown:
        'Require `https:`, look up DNS before fetching, reject local/private IPs (`127.`, `10.`, `169.254.`, `192.168.`), and set `redirect: "error"`.',
    },
  ],
  workingExamples: [
    {
      id: '6.4-ex-1',
      title: 'Path-Traversal Guard (Safe File Path Builder)',
      language: 'typescript',
      code: `import path from "node:path";

const UPLOAD_ROOT = path.resolve("/var/app/uploads");

export function resolveSafeUploadPath(untrustedName: string): string {
  const fileNameOnly = path.basename(untrustedName);
  const fullPath = path.resolve(UPLOAD_ROOT, fileNameOnly);

  if (!fullPath.startsWith(UPLOAD_ROOT + path.sep)) {
    throw new Error("Invalid file path");
  }

  return fullPath;
}`,
      explanation:
        '- `UPLOAD_ROOT`: Fixes the one folder where user uploads are allowed to live.\n- `path.basename(untrustedName)`: Strips out any folder parts like `../../` so only `"avatar.png"` remains.\n- `path.resolve(UPLOAD_ROOT, fileNameOnly)`: Builds the full normalized disk path.\n- `fullPath.startsWith(UPLOAD_ROOT + path.sep)`: Double-checks that the final path still lives strictly inside `UPLOAD_ROOT` before opening the file.',
    },
    {
      id: '6.4-ex-2',
      title: 'SSRF-Safe Webhook Fetcher (HTTPS + DNS IP Check)',
      language: 'typescript',
      code: `import dns from "node:dns/promises";
import { z } from "zod";

function isPrivateIp(ip: string): boolean {
  return (
    ip === "::1" ||
    ip.startsWith("127.") ||
    ip.startsWith("10.") ||
    ip.startsWith("192.168.") ||
    ip.startsWith("169.254.") ||
    ip.startsWith("fc") ||
    ip.startsWith("fd")
  );
}

export async function safeWebhookFetch(rawUrl: string): Promise<Response> {
  const url = new URL(z.string().url().parse(rawUrl));
  if (url.protocol !== "https:") {
    throw new Error("Only HTTPS URLs are allowed");
  }

  const { address } = await dns.lookup(url.hostname);
  if (isPrivateIp(address)) {
    throw new Error("Internal network addresses are blocked");
  }

  return fetch(url, { redirect: "error", signal: AbortSignal.timeout(3000) });
}`,
      explanation:
        '- `z.string().url().parse(rawUrl)` + `url.protocol !== "https:"`: Ensures the input is a valid URL using HTTPS only (blocking `file://` or plain `http://`).\n- `await dns.lookup(url.hostname)`: Finds the real IP address behind the domain name before connecting.\n- `isPrivateIp(address)`: Blocks localhost (`127.`, `::1`), private LAN ranges (`10.`, `192.168.`, `fc/fd`), and cloud metadata (`169.254.`).\n- `redirect: "error"`: Stops an attacker’s domain from redirecting our server internally with an HTTP `302`.\n- `AbortSignal.timeout(3000)`: Ensures a slow external server cannot hang our request forever.',
    },
  ],
  commonMistakes: [
    {
      mistake: 'Echoing `req.header("Origin")` straight into `Access-Control-Allow-Origin` when using cookies.',
      fix: 'Check `ALLOWED_ORIGINS.has(origin)` against an explicit list first.',
    },
    {
      mistake: 'Blocking SSRF with only a simple text check (`!url.includes("localhost")`).',
      fix: 'Attackers bypass text checks with DNS aliases or `302` redirects. Always check the resolved DNS IP and set `redirect: "error"`.',
    },
    {
      mistake: 'Using `path.join(BASE, file)` without checking `startsWith(BASE + path.sep)`.',
      fix: '`path.join("/app/uploads", "../../etc/passwd")` still escapes! Use `path.basename` + `path.resolve` + `startsWith`.',
    },
  ],
  exercise: {
    id: '6.4-ex',
    title: 'Harden a File Import & Avatar Webhook Service',
    instructionsMarkdown:
      'Implement:\n1. `strictCors` + `verifyCsrf` middleware using an explicit origin allow-list and custom header token match.\n2. `safeReadAttachment(filename)` preventing `../` directory escape.\n3. `fetchRemoteAvatar(url)` validating HTTPS, resolving DNS to reject private/loopback/metadata IPs, and setting `redirect: "error"`.',
    acceptanceChecklist: [
      'CORS never reflects arbitrary unknown origins',
      'State-changing routes enforce CSRF check when using cookies',
      'Path traversal sequences like ../../etc/passwd throw cleanly',
      'SSRF check inspects resolved IP from dns.lookup and disables redirects',
    ],
  },
};

export const RECIPE_9_4: RecipeLessonContent = {
  purposeMarkdown:
    'Fix Dual-Write bugs between PostgreSQL and background queues/brokers using the Transactional Outbox pattern on the sender and an Idempotent Inbox table on the receiver.',
  whenToUseMarkdown:
    'Use this pattern whenever creating a database row (`INSERT INTO orders`) must reliably trigger follow-up background work (emails, billing events, loyalty points) without losing events or sending phantom events.',
  setupCommands: [
    {
      id: '9.4-cmd-1',
      label: 'Create outbox_events and inbox_processed_events tables',
      command: 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/004_outbox_inbox.sql',
    },
  ],
  coreApisMarkdown: [
    '- Single SQL transaction (`BEGIN ... INSERT orders ... INSERT outbox_events ... COMMIT`): Saves business data and event together.',
    '- Partial index (`WHERE published_at IS NULL`) + `FOR UPDATE SKIP LOCKED`: Lets worker loops grab small batches without stepping on each other.',
    '- `INSERT INTO inbox_processed_events (event_id) ON CONFLICT (event_id) DO NOTHING RETURNING event_id`: Safely ignores duplicate event deliveries.',
  ].join('\n'),
  workflowSteps: [
    {
      stepNumber: 1,
      title: 'Create Outbox & Inbox tables with a partial index',
      detailMarkdown:
        'Add `outbox_events` with an index on `WHERE published_at IS NULL` so workers only scan unsent events.',
      code: {
        id: '9.4-step-1',
        title: 'Outbox and Inbox PostgreSQL tables',
        language: 'sql',
        code: `CREATE TABLE outbox_events (
  id UUID PRIMARY KEY,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ
);

CREATE INDEX idx_outbox_pending
  ON outbox_events (created_at ASC)
  WHERE published_at IS NULL;

CREATE TABLE inbox_processed_events (
  event_id UUID PRIMARY KEY,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`,
        explanation:
          '- `outbox_events`: Stores each pending event alongside a `published_at` timestamp that starts `NULL`.\n- `idx_outbox_pending ... WHERE published_at IS NULL`: Keeps the worker lookup fast forever by ignoring already-sent events.\n- `inbox_processed_events`: Remembers every `event_id` that a consumer has already handled so duplicates are skipped safely.',
      },
    },
    {
      stepNumber: 2,
      title: 'Save the business row and outbox event in one transaction',
      detailMarkdown:
        'Never publish straight to Kafka/RabbitMQ inside your API route—commit both Postgres rows together instead.',
    },
    {
      stepNumber: 3,
      title: 'Drain unsent rows with a worker using `FOR UPDATE SKIP LOCKED`',
      detailMarkdown:
        'Poll a small batch of unsent rows, publish them, and set `published_at = NOW()`.',
    },
    {
      stepNumber: 4,
      title: 'Deduplicate on the consumer side with the Inbox table',
      detailMarkdown:
        'Insert `event_id` with `ON CONFLICT DO NOTHING` in the same transaction as the consumer’s update; exit early if no row was inserted.',
    },
  ],
  workingExamples: [
    {
      id: '9.4-ex-1',
      title: 'Producer + Outbox Relay Worker',
      language: 'typescript',
      code: `import crypto from "node:crypto";

export async function createOrderWithOutbox(pool: PgPool, customerId: string, totalCents: number) {
  const orderId = crypto.randomUUID();
  const eventId = crypto.randomUUID();

  await pool.transaction(async (tx) => {
    await tx.query("INSERT INTO orders (id, customer_id, total_cents) VALUES ($1, $2, $3)", [
      orderId,
      customerId,
      totalCents,
    ]);
    await tx.query("INSERT INTO outbox_events (id, event_type, payload) VALUES ($1, $2, $3)", [
      eventId,
      "order.created",
      JSON.stringify({ orderId, customerId, totalCents }),
    ]);
  });

  return orderId;
}

export async function relayOutboxBatch(pool: PgPool, publish: (type: string, msg: unknown) => Promise<void>) {
  await pool.transaction(async (tx) => {
    const rows = await tx.query(
      "SELECT id, event_type, payload FROM outbox_events WHERE published_at IS NULL ORDER BY created_at ASC LIMIT 20 FOR UPDATE SKIP LOCKED"
    );

    for (const row of rows) {
      await publish(row.event_type, { eventId: row.id, payload: row.payload });
      await tx.query("UPDATE outbox_events SET published_at = NOW() WHERE id = $1", [row.id]);
    }
  });
}`,
      explanation:
        '- `createOrderWithOutbox`: Writes both the `orders` row and the `outbox_events` row inside one `pool.transaction(...)`—either both succeed or both roll back.\n- `FOR UPDATE SKIP LOCKED`: Lets multiple relay workers grab up to 20 unsent events each without ever grabbing the same event twice.\n- `await publish(...)` then `UPDATE ... SET published_at = NOW()`: Marks each event sent right after the broker confirms it.',
    },
    {
      id: '9.4-ex-2',
      title: 'Idempotent Inbox Consumer (Skips Duplicate Events)',
      language: 'typescript',
      code: `export async function consumeOrderCreated(
  pool: PgPool,
  msg: { eventId: string; payload: { customerId: string; totalCents: number } }
) {
  await pool.transaction(async (tx) => {
    const claimed = await tx.query(
      "INSERT INTO inbox_processed_events (event_id) VALUES ($1) ON CONFLICT (event_id) DO NOTHING RETURNING event_id",
      [msg.eventId]
    );

    if (claimed.length === 0) return;

    const points = Math.floor(msg.payload.totalCents / 100);
    await tx.query("UPDATE loyalty_points SET balance = balance + $1 WHERE customer_id = $2", [
      points,
      msg.payload.customerId,
    ]);
  });
}`,
      explanation:
        '- `ON CONFLICT (event_id) DO NOTHING RETURNING event_id`: Tries to record this `eventId` in `inbox_processed_events`. If it was already processed earlier, Postgres quietly skips the insert and returns `0` rows.\n- `if (claimed.length === 0) return;`: Exits immediately on duplicates so the customer never gets double loyalty points.\n- Same transaction: Both recording the `eventId` and adding `loyalty_points` commit together atomically.',
    },
  ],
  commonMistakes: [
    {
      mistake: 'Polling `outbox_events` with plain `SELECT` instead of `FOR UPDATE SKIP LOCKED`.',
      fix: 'With 2+ worker processes, plain `SELECT` reads the exact same events twice; `FOR UPDATE SKIP LOCKED` assigns separate batches.',
    },
    {
      mistake: 'Updating consumer state first and saving `inbox_processed_events` in a separate query.',
      fix: 'Always put `ON CONFLICT DO NOTHING` and the consumer `UPDATE` in the same local transaction.',
    },
    {
      mistake: 'Never cleaning up old published rows in `outbox_events`.',
      fix: 'Run a scheduled cleanup job deleting rows where `published_at < NOW() - INTERVAL \'7 days\'`.',
    },
  ],
  exercise: {
    id: '9.4-ex',
    title: 'Build an Atomic Order Outbox & Idempotent Loyalty Consumer',
    instructionsMarkdown:
      'Implement:\n1. PostgreSQL migration with `outbox_events` (partial index on `published_at IS NULL`) and `inbox_processed_events`.\n2. `placeOrder` writing `orders` + `outbox_events` atomically.\n3. `drainOutboxBatch` using `FOR UPDATE SKIP LOCKED`.\n4. `consumeOrderCreated` deduplicating via `ON CONFLICT DO NOTHING` in the same transaction as awarding points.',
    acceptanceChecklist: [
      'Partial index covers unpublished outbox rows only',
      'Orders and outbox rows commit inside a single BEGIN/COMMIT transaction',
      'Relay worker uses FOR UPDATE SKIP LOCKED',
      'Consumer safely ignores duplicate deliveries of the same eventId',
    ],
  },
};

export const RECIPE_10_2: RecipeLessonContent = {
  purposeMarkdown:
    'Implement safe Redis Cache-Aside reads and updates using jittered TTLs, post-update `DEL` invalidation, singleflight stampede prevention, and short negative caching.',
  whenToUseMarkdown:
    'Use this recipe for read-heavy endpoints (products, settings, user profiles) where Postgres gets hammered by traffic bursts and slight staleness (seconds) is acceptable.',
  setupCommands: [
    {
      id: '10.2-cmd-1',
      label: 'Install ioredis client',
      command: 'npm install ioredis',
    },
    {
      id: '10.2-cmd-2',
      label: 'Verify Redis TTL & hit rates in local CLI',
      command: 'redis-cli INFO stats | grep -E "keyspace_hits|keyspace_misses"',
    },
  ],
  coreApisMarkdown: [
    '- `redis.get(key)` & `redis.set(key, json, "EX", ttl)`: Reads and writes cached JSON with an expiration timer.',
    '- `redis.del(key)` after DB commit: Clears old cached data once Postgres saves the new value.',
    '- `inFlight` Map + `"__NULL__"` marker: Lets 100 concurrent misses share 1 DB query and stops repeated lookups for fake IDs.',
  ].join('\n'),
  workflowSteps: [
    {
      stepNumber: 1,
      title: 'Read from Redis, check for `"__NULL__"`, and coalesce misses',
      detailMarkdown:
        'Check Redis first; return `null` on `"__NULL__"` markers, share one in-progress DB promise across concurrent misses, and add random jitter to `EX` seconds.',
    },
    {
      stepNumber: 2,
      title: 'Delete the cache key AFTER updating Postgres',
      detailMarkdown:
        'Always commit the Postgres `UPDATE` first, then run `redis.del(key)` so another reader cannot re-cache the old value mid-update.',
    },
    {
      stepNumber: 3,
      title: 'Warm top hot keys before peak traffic hits',
      detailMarkdown:
        'Pre-load your most popular items after a fresh Redis restart so the database does not take a sudden cold-start spike.',
    },
  ],
  workingExamples: [
    {
      id: '10.2-ex-1',
      title: 'Stampede-Safe Cache-Aside Read + Negative Cache',
      language: 'typescript',
      code: `import Redis from "ioredis";

const NULL_MARKER = "__NULL__";
const inFlight = new Map<string, Promise<Product | null>>();

function randomTtlSeconds(): number {
  return 300 + Math.floor(Math.random() * 60);
}

async function loadAndCacheProduct(redis: Redis, db: ProductRepo, id: string) {
  const key = \`product:\${id}\`;
  try {
    const product = await db.findById(id);
    if (product) {
      await redis.set(key, JSON.stringify(product), "EX", randomTtlSeconds());
    } else {
      await redis.set(key, NULL_MARKER, "EX", 30);
    }
    return product;
  } finally {
    inFlight.delete(key);
  }
}

export async function getProduct(redis: Redis, db: ProductRepo, id: string): Promise<Product | null> {
  const key = \`product:\${id}\`;
  const cached = await redis.get(key);
  if (cached === NULL_MARKER) return null;
  if (cached) return JSON.parse(cached) as Product;

  const existingLoad = inFlight.get(key);
  if (existingLoad) return existingLoad;

  const newLoad = loadAndCacheProduct(redis, db, id);
  inFlight.set(key, newLoad);
  return newLoad;
}`,
      explanation:
        '- `randomTtlSeconds()`: Adds 0–59 random seconds onto 300s so thousands of keys do not expire at the exact same second.\n- `cached === NULL_MARKER`: Stops bots requesting fake IDs from hitting Postgres over and over by caching `"missing"` for 30 seconds.\n- `inFlight` Map: If 50 users ask for `"product:99"` while it is missing, only the first call runs `loadAndCacheProduct`; the other 49 wait on that exact same promise.\n- `finally { inFlight.delete(key); }`: Cleans up the map once the DB load finishes.',
    },
    {
      id: '10.2-ex-2',
      title: 'Update DB First, Then Invalidate Cache + Warm Keys',
      language: 'typescript',
      code: `export async function updateProductPrice(redis: Redis, db: ProductRepo, id: string, priceCents: number) {
  await db.updatePrice(id, priceCents);
  await redis.del(\`product:\${id}\`);
}

export async function warmHotProducts(redis: Redis, db: ProductRepo, ids: string[]) {
  for (const id of ids) {
    const row = await db.findById(id);
    if (row) {
      await redis.set(\`product:\${id}\`, JSON.stringify(row), "EX", randomTtlSeconds());
    }
  }
}`,
      explanation:
        '- `await db.updatePrice(...)` before `await redis.del(...)`: Updates Postgres (source of truth) **first**, then deletes the stale Redis key so the next reader loads fresh data.\n- `warmHotProducts`: Loops through top IDs after deploy to populate Redis with staggered jittered TTLs before traffic arrives.',
    },
  ],
  commonMistakes: [
    {
      mistake: 'Setting identical fixed TTLs (`EX 3600`) on thousands of warmed keys.',
      fix: 'Add random jitter (`3600 + rand(0..300)`) so keys expire gradually instead of causing a massive spike.',
    },
    {
      mistake: 'Caching `null` forever without a short expiration.',
      fix: 'Keep `"__NULL__"` markers short (15–60 seconds) and delete the key if that ID gets created later.',
    },
    {
      mistake: 'Running `redis.del(key)` before Postgres commits the update.',
      fix: 'Always save to Postgres first, then delete the cache key.',
    },
  ],
  exercise: {
    id: '10.2-ex',
    title: 'Build a Stampede-Safe Product Cache Layer',
    instructionsMarkdown:
      'Build product caching helpers supporting:\n1. Cache-aside reads with randomized TTL jitter (`base + 0..60s`).\n2. Short-lived (`30s`) negative caching for missing product IDs.\n3. In-process singleflight deduplication so 50 concurrent cache misses trigger only 1 DB read.\n4. Post-commit `DEL` invalidation on `updateProductPrice`.',
    acceptanceChecklist: [
      'TTLs include randomized jitter instead of uniform fixed expirations',
      'Missing IDs store a short-TTL sentinel instead of hitting DB repeatedly',
      'Concurrent misses coalesce onto one pending DB promise and clean up in finally()',
      'Mutations commit DB updates before calling redis.del',
    ],
  },
};

export const RECIPE_10_4: RecipeLessonContent = {
  purposeMarkdown:
    'Keep caches consistent and run exclusive jobs safely across multiple server containers using shared Redis, Pub/Sub invalidation broadcasts, and safe owner-token distributed locks.',
  whenToUseMarkdown:
    'Apply this recipe as soon as you run 2+ backend server containers—where local in-memory `Map` caches get out of sync across pods or cron/webhook tasks might run twice at once.',
  setupCommands: [
    {
      id: '10.4-cmd-1',
      label: 'Install ioredis for shared cache + Pub/Sub invalidation',
      command: 'npm install ioredis',
    },
  ],
  coreApisMarkdown: [
    '- Separate Redis subscriber client (`sub.subscribe("cache:evict")`): Broadcasts cache deletions immediately to every server pod.',
    '- `redis.set(lockKey, ownerToken, "PX", ttlMs, "NX")`: Acquires an expiring lock only if nobody else currently holds it.',
    '- Lua `EVAL` compare-and-delete: Releases a lock **only** if it still contains your unique `ownerToken`.',
  ].join('\n'),
  workflowSteps: [
    {
      stepNumber: 1,
      title: 'Move shared cache to Redis and broadcast local L1 evictions',
      detailMarkdown:
        'Keep shared state in Redis; if a pod also keeps a fast local L1 `Map`, clear every pod via Redis Pub/Sub whenever data changes.',
    },
    {
      stepNumber: 2,
      title: 'Acquire locks with a unique `ownerToken` and a `PX` timeout',
      detailMarkdown:
        'Always generate a unique `crypto.randomUUID()` token and set a millisecond expiration (`PX`) so a crashed worker never locks the job forever.',
    },
    {
      stepNumber: 3,
      title: 'Release locks safely with atomic Lua compare-and-delete',
      detailMarkdown:
        'Run a short Lua script in `finally` that checks `GET == ownerToken` before calling `DEL`, so a slow worker never deletes a newer worker’s lock.',
    },
  ],
  workingExamples: [
    {
      id: '10.4-ex-1',
      title: 'Broadcast Cache Invalidation Across All Pods (Pub/Sub)',
      language: 'typescript',
      code: `import Redis from "ioredis";

export function createCacheSync(redis: Redis, sub: Redis) {
  const localL1 = new Map<string, string>();

  sub.subscribe("cache:evict");
  sub.on("message", (_channel, key) => {
    localL1.delete(key);
  });

  return {
    localL1,
    async invalidateEverywhere(key: string) {
      localL1.delete(key);
      await redis.del(key);
      await redis.publish("cache:evict", key);
    },
  };
}`,
      explanation:
        '- `redis` vs `sub`: Uses two separate Redis clients because a Redis client in `SUBSCRIBE` mode cannot run normal `GET`/`DEL` commands.\n- `sub.on("message", ...)`: Whenever any pod publishes a key name to `"cache:evict"`, every pod immediately removes that key from its own `localL1` map.\n- `invalidateEverywhere(key)`: Clears our local map, deletes from shared Redis, and tells all sibling pods to drop it too.',
    },
    {
      id: '10.4-ex-2',
      title: 'Safe Redis Distributed Lock (NX + PX + Owner-Token Lua Unlock)',
      language: 'typescript',
      code: `import crypto from "node:crypto";
import Redis from "ioredis";

const RELEASE_LOCK_LUA = \`
  if redis.call("GET", KEYS[1]) == ARGV[1] then
    return redis.call("DEL", KEYS[1])
  end
  return 0
\`;

export async function runWithLock(redis: Redis, lockKey: string, ttlMs: number, task: () => Promise<void>) {
  const ownerToken = crypto.randomUUID();
  const acquired = await redis.set(lockKey, ownerToken, "PX", ttlMs, "NX");
  if (acquired !== "OK") return false;

  try {
    await task();
    return true;
  } finally {
    await redis.eval(RELEASE_LOCK_LUA, 1, lockKey, ownerToken);
  }
}`,
      explanation:
        '- `ownerToken = crypto.randomUUID()`: Gives this exact run a unique secret ID so we can prove later that the lock is still ours.\n- `redis.set(lockKey, ownerToken, "PX", ttlMs, "NX")`: Sets the key **only if it does not exist** (`NX`) and auto-expires after `ttlMs` (`PX`) if our server crashes.\n- `if (acquired !== "OK") return false`: Another pod already holds the lock, so we skip cleanly.\n- `RELEASE_LOCK_LUA` in `finally`: Runs atomically inside Redis to check `GET == ownerToken` before calling `DEL`, preventing an expired slow worker from accidentally unlocking someone else.',
    },
  ],
  commonMistakes: [
    {
      mistake: 'Unlocking Redis with a plain `await redis.del(lockKey)`.',
      fix: 'If your task took longer than `ttlMs`, another pod owns the lock now—always compare `ownerToken` inside Lua before `DEL`.',
    },
    {
      mistake: 'Reusing the same `ioredis` client for both `GET/SET` and `SUBSCRIBE`.',
      fix: 'Always create a dedicated subscriber `Redis` instance for Pub/Sub.',
    },
    {
      mistake: 'Relying only on a Redis TTL lock to protect money transfers during network hiccups.',
      fix: 'Back up critical writes with database fencing tokens (`WHERE fence < $token`) or Postgres row locks.',
    },
  ],
  exercise: {
    id: '10.4-ex',
    title: 'Coordinate Fleet Caches & Exclusive Worker Locks',
    instructionsMarkdown:
      'Build fleet cache sync and lock helpers using two Redis connections (command + subscriber):\n1. Broadcast key invalidations over `cache:evict`.\n2. Implement `runWithLock(redis, lockKey, ttlMs, fn)` acquiring with `SET NX PX` + `crypto.randomUUID()` and releasing via compare-and-delete Lua.',
    acceptanceChecklist: [
      'Uses separate Redis clients for commands and Pub/Sub subscription',
      'Lock acquisition combines NX, PX ttlMs, and unique ownerToken',
      'finally block uses atomic Lua EVAL checking ownerToken before DEL',
      'Local L1 cache is cleared on every pod when invalidateEverywhere runs',
    ],
  },
};

export const RECIPE_12_5: RecipeLessonContent = {
  purposeMarkdown:
    'Keep your backend responsive during third-party outages and traffic spikes using `AbortSignal.timeout`, jittered retries, simple circuit breakers, `/readyz` health checks, and `SIGTERM` graceful shutdown.',
  whenToUseMarkdown:
    'Use these patterns around every external HTTP API call and on your main Express server before deploying to production.',
  setupCommands: [
    {
      id: '12.5-cmd-1',
      label: 'Test readiness endpoint status during shutdown testing',
      command: 'curl -i http://localhost:3000/readyz',
    },
  ],
  coreApisMarkdown: [
    '- `AbortSignal.timeout(1500)`: Stops slow external `fetch` calls after 1.5 seconds so connections do not pile up.',
    '- Jittered retry: Retries temporary network hiccups on safe reads (`GET`) with a small random wait.',
    '- Simple Circuit Breaker + Fallback: Tracks consecutive errors and temporarily skips calling a broken partner API, returning safe default data instead.',
    '- `/healthz`, `/readyz`, and `SIGTERM` + `server.close()`: Lets load balancers drain live requests cleanly during deploys.',
  ].join('\n'),
  workflowSteps: [
    {
      stepNumber: 1,
      title: 'Put a timeout, concurrency cap, and fallback around outbound `fetch` calls',
      detailMarkdown:
        'Limit how many calls run at once, pass `AbortSignal.timeout(1500)`, and return a safe default value if the external service is down.',
    },
    {
      stepNumber: 2,
      title: 'Retry only safe/idempotent calls with random jitter',
      detailMarkdown:
        'Only retry safe `GET` requests (or `POST`s with an `Idempotency-Key`), and add `Math.random()` to delays so clients do not slam a recovering API at once.',
    },
    {
      stepNumber: 3,
      title: 'Add `/healthz`, `/readyz`, and `SIGTERM` graceful drain',
      detailMarkdown:
        'Mark `shuttingDown = true` on `SIGTERM` so `/readyz` returns `503` immediately while `server.close()` finishes active requests before exiting.',
    },
  ],
  workingExamples: [
    {
      id: '12.5-ex-1',
      title: 'Resilient External API Call (Timeout + Retry + Simple Circuit Breaker)',
      language: 'typescript',
      code: `let consecutiveFailures = 0;
let openUntilMs = 0;
const FALLBACK_ITEMS = ["popular-1", "popular-2"];

export async function fetchRecommendations(userId: string): Promise<string[]> {
  if (Date.now() < openUntilMs) {
    return FALLBACK_ITEMS;
  }

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(\`https://recs.internal/users/\${userId}\`, {
        signal: AbortSignal.timeout(1500),
      });
      if (!res.ok) throw new Error(\`HTTP \${res.status}\`);

      consecutiveFailures = 0;
      return (await res.json()) as string[];
    } catch {
      if (attempt === 1) {
        await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 120)));
      }
    }
  }

  consecutiveFailures += 1;
  if (consecutiveFailures >= 5) {
    openUntilMs = Date.now() + 20_000;
  }
  return FALLBACK_ITEMS;
}`,
      explanation:
        '- `if (Date.now() < openUntilMs)`: Circuit breaker check—if the partner failed 5 times recently, skip waiting completely for 20 seconds and return `FALLBACK_ITEMS` right away.\n- `AbortSignal.timeout(1500)`: Automatically cancels `fetch` if the partner takes longer than 1.5 seconds.\n- `for (let attempt = 1; attempt <= 2; attempt++)`: Tries up to 2 times for this safe `GET` call, waiting a random 0–119 ms before the second try so retries spread out.\n- `consecutiveFailures`: Resets to `0` on any success; after `5` failed calls in a row, opens the breaker for 20 seconds and falls back cleanly instead of crashing the user’s page.',
    },
    {
      id: '12.5-ex-2',
      title: 'Health/Readiness Probes + Zero-Drop SIGTERM Shutdown',
      language: 'typescript',
      code: `import type { Server } from "node:http";
import express from "express";

export function setupProbesAndShutdown(app: express.Express, db: PgPool, server: Server) {
  let shuttingDown = false;

  app.get("/healthz", (_req, res) => {
    res.status(200).json({ ok: true });
  });

  app.get("/readyz", async (_req, res) => {
    if (shuttingDown) {
      res.status(503).json({ ready: false });
      return;
    }
    try {
      await db.query("SELECT 1");
      res.status(200).json({ ready: true });
    } catch {
      res.status(503).json({ ready: false });
    }
  });

  process.on("SIGTERM", () => {
    shuttingDown = true;
    server.close(async () => {
      await db.end();
      process.exit(0);
    });
  });
}`,
      explanation:
        '- `/healthz`: Quick liveness check returning `200` as long as the Node.js process is alive.\n- `/readyz`: Checks `shuttingDown` and runs `SELECT 1` on Postgres so load balancers only send traffic to servers ready to handle work.\n- `process.on("SIGTERM", ...)`: Runs when Kubernetes/Docker asks the app to stop during a deploy.\n- `shuttingDown = true`: Immediately flips `/readyz` to `503` so the load balancer stops sending **new** requests.\n- `server.close(async () => { await db.end(); process.exit(0); })`: Waits for active in-flight HTTP requests to finish, closes the DB pool cleanly, and then exits.',
    },
  ],
  commonMistakes: [
    {
      mistake: 'Retrying `POST /charges` automatically on timeout without an `Idempotency-Key`.',
      fix: 'If the payment succeeded right before the network dropped, blind retry charges the customer twice!',
    },
    {
      mistake: 'Using identical fixed retry delays (`setTimeout(..., 1000)`) across hundreds of clients.',
      fix: 'Fixed delays cause synchronized traffic waves; always add random jitter (`Math.random()`).',
    },
    {
      mistake: 'Calling `process.exit(0)` or `db.end()` inside `SIGTERM` before `server.close()` finishes.',
      fix: 'Flip `/readyz` to `503`, call `server.close()`, and close the DB pool inside the `server.close` callback.',
    },
  ],
  exercise: {
    id: '12.5-ex',
    title: 'Implement a Resilient Outbound Client & Zero-Drop Shutdown',
    instructionsMarkdown:
      'Build:\n1. A timeout + jittered-retry + circuit-breaker wrapper around `fetch` with `AbortSignal.timeout(1500)` returning a degraded fallback when tripped.\n2. Express load-shedding middleware returning `503` + `Retry-After` when active overload crosses a threshold.\n3. `/healthz`, DB-checked `/readyz`, and `SIGTERM` graceful `server.close()` handler.',
    acceptanceChecklist: [
      'Every outbound fetch specifies AbortSignal.timeout',
      'Circuit breaker fails fast when open and falls back to degraded default',
      'Load shedding sets 503 with Retry-After header when overloaded',
      'SIGTERM flips readiness to 503 before draining active connections via server.close()',
    ],
  },
};
