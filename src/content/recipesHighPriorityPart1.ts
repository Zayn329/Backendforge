import { RecipeLessonContent } from '../types';

export const RECIPE_3_2: RecipeLessonContent = {
  purposeMarkdown:
    'Assemble a predictable HTTP request processing pipeline in Node.js + Express/TypeScript where request context, authentication, Zod input validation, timeout/client-disconnect cancellation, and error handling run in strict order.',
  whenToUseMarkdown:
    'Use this pipeline pattern in every HTTP API service so shared tasks (`requestId`, auth, payload validation, timeouts, and safe `500` masking) stay in clean middleware instead of repeating inside every route.',
  setupCommands: [
    {
      id: '3.2-cmd-1',
      label: 'Install Express, Zod, and TypeScript types',
      command: 'npm install express zod && npm install -D @types/express',
      notes: 'Uses Zod to check incoming JSON safely and Express for routing and middleware.',
    },
    {
      id: '3.2-cmd-2',
      label: 'Verify pipeline compiles under strict TypeScript',
      command: 'npx tsc --noEmit',
    },
  ],
  coreApisMarkdown: [
    '- `express.json({ limit: "256kb" })`: Parses JSON bodies while capping size so huge payloads cannot crash memory.',
    '- `AbortController` + `req.on("close")`: Cancels slow work automatically when the request times out or the user closes their tab.',
    '- `schema.safeParse(req.body)`: Checks incoming JSON without throwing messy exceptions.',
    '- Error middleware `(err, req, res, next)`: Runs at the bottom of `app.ts` to hide internal bugs behind clean `500` JSON.',
  ].join('\n'),
  workflowSteps: [
    {
      stepNumber: 1,
      title: 'Create requestId and a timeout timer first',
      detailMarkdown:
        'Attach a `requestId` and an `AbortController` on `res.locals` at the top of the middleware stack so every later route shares cancellation and tracing.',
      code: {
        id: '3.2-step-1',
        title: 'Simple request-ID + timeout middleware',
        language: 'typescript',
        code: `import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";

export function requestContext(req: Request, res: Response, next: NextFunction) {
  const requestId = req.header("x-request-id") || crypto.randomUUID();
  const controller = new AbortController();

  res.locals.requestId = requestId;
  res.locals.signal = controller.signal;
  res.setHeader("X-Request-Id", requestId);

  const timer = setTimeout(() => {
    controller.abort();
    if (!res.headersSent) {
      res.status(504).json({ error: "Request timed out", requestId });
    }
  }, 10_000);

  req.on("close", () => {
    clearTimeout(timer);
    if (!res.writableEnded) controller.abort();
  });
  res.on("finish", () => clearTimeout(timer));

  next();
}`,
        explanation:
          '- `req.header("x-request-id") || crypto.randomUUID()`: Reuses a tracing ID from the caller or makes a fresh unique ID.\n- `new AbortController()`: Creates a cancel switch (`controller.signal`) you can pass to `fetch` or DB calls.\n- `res.locals`: Stores data safely for **this request only** so two users never mix up their IDs.\n- `setTimeout(..., 10_000)`: Cancels the request and sends `504` if it takes longer than 10 seconds, checking `!res.headersSent` so Express never tries to send two responses.\n- `req.on("close", ...)` and `res.on("finish", ...)`: Stops the timer cleanly and cancels leftover work if the client disconnects early.',
      },
    },
    {
      stepNumber: 2,
      title: 'Check Auth before validating large request bodies',
      detailMarkdown:
        'Verify who the caller is first so unauthenticated requests fail immediately with `401` before spending CPU checking payloads.',
    },
    {
      stepNumber: 3,
      title: 'Put fixed routes before `:id` parameter routes',
      detailMarkdown:
        'Register specific paths like `GET /orders/summary` before `GET /orders/:id` so Express does not treat `"summary"` as an order ID.',
    },
    {
      stepNumber: 4,
      title: 'Finish with one central error middleware at the bottom',
      detailMarkdown:
        'Register one 4-argument `(err, req, res, next)` handler after all routes, checking `res.headersSent` first and hiding unknown internal errors behind `500`.',
    },
  ],
  workingExamples: [
    {
      id: '3.2-ex-1',
      title: 'Step-by-step route pipeline: Auth check + Zod input validation',
      language: 'typescript',
      code: `import express, { type Request, type Response, type NextFunction } from "express";
import { z } from "zod";

const app = express();
app.use(express.json({ limit: "256kb" }));

function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.header("authorization")) {
    res.status(401).json({ error: "Please log in first" });
    return;
  }
  res.locals.userId = "user_42";
  next();
}

const createOrderSchema = z.object({
  itemId: z.string().min(1),
  quantity: z.number().int().min(1).max(50),
});

app.get("/orders/summary", (_req, res) => {
  res.json({ totalOrders: 12 });
});

app.post("/orders", requireAuth, (req, res, next) => {
  const result = createOrderSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: "Invalid input", issues: result.error.flatten().fieldErrors });
    return;
  }
  try {
    res.status(201).json({ data: { id: "ord_101", userId: res.locals.userId, ...result.data } });
  } catch (err) {
    next(err);
  }
});`,
      explanation:
        '- `app.use(express.json({ limit: "256kb" }))`: Reads JSON bodies up to 256 KB.\n- `requireAuth`: Runs first on `POST /orders`; sends `401` immediately if the `Authorization` header is missing, otherwise saves `res.locals.userId` and calls `next()`.\n- `app.get("/orders/summary", ...)`: Placed before any `/orders/:id` route so `"summary"` matches cleanly.\n- `createOrderSchema.safeParse(req.body)`: Checks that `itemId` is non-empty text and `quantity` is a whole number from `1` to `50`. On bad input, returns `400`.\n- `try { ... } catch (err) { next(err); }`: Passes unexpected crashes down to the bottom error handler.',
    },
    {
      id: '3.2-ex-2',
      title: 'Central error boundary at the bottom of app.ts',
      language: 'typescript',
      code: `app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  console.error("Unhandled request error:", err);
  res.status(500).json({
    error: "Something went wrong on our server",
  });
});`,
      explanation:
        '- Four arguments `(err, _req, res, next)`: Express knows this is an error handler ONLY because it has 4 parameters.\n- `if (res.headersSent)`: Checks if a timeout or earlier handler already started sending a reply so Express does not crash.\n- `console.error(...)`: Logs the real error details privately for developers.\n- `res.status(500).json(...)`: Sends a safe generic message to the caller without exposing internal stack traces or database details.',
    },
  ],
  commonMistakes: [
    {
      mistake: 'Writing `app.use(errorMiddleware)` above your routes.',
      fix: 'Register the 4-argument error handler AFTER all routes so `next(err)` from any handler reaches it.',
    },
    {
      mistake: 'Saving `currentUserId` in a global variable outside the route.',
      fix: 'Always store per-request values on `res.locals` so concurrent users never overwrite each other.',
    },
    {
      mistake: 'Sending a response after a timeout already sent `504`.',
      fix: 'Check `if (!res.headersSent)` before writing JSON when using timeouts to avoid `ERR_HTTP_HEADERS_SENT` crashes.',
    },
  ],
  exercise: {
    id: '3.2-ex',
    title: 'Build a Timeout-Safe Order Pipeline',
    instructionsMarkdown:
      'Implement a small Express router with:\n1. Request-ID + `AbortController` timeout middleware (`504` after 3000ms + socket `"close"` abort).\n2. `requireAuth` middleware setting `res.locals.userId` (or returning `401`).\n3. `GET /orders/summary` placed before `GET /orders/:id`.\n4. `POST /orders` validated via Zod + centralized error middleware masking unknown errors behind `500`.',
    acceptanceChecklist: [
      'GET /orders/summary resolves to the summary handler rather than matching :id',
      'Missing Authorization header short-circuits with 401 before validation',
      'Invalid body returns 400 with field-level Zod errors',
      'Client disconnect triggers controller.abort() and timeout avoids ERR_HTTP_HEADERS_SENT',
      'Unhandled thrown errors return 500 JSON without leaking stack traces',
    ],
  },
};

export const RECIPE_3_3: RecipeLessonContent = {
  purposeMarkdown:
    'Design clean REST API endpoints using plural resource URLs, `Idempotency-Key` safe retries on `POST`, cursor pagination, safe sorting, and `/v1` versioning.',
  whenToUseMarkdown:
    'Apply this recipe whenever building list endpoints, order/payment creation endpoints that mobile clients might retry on shaky Wi-Fi, or public APIs that need to grow without breaking older clients.',
  setupCommands: [
    {
      id: '3.3-cmd-1',
      label: 'Install Express, Zod, and pg driver',
      command: 'npm install express zod pg && npm install -D @types/express @types/pg',
    },
    {
      id: '3.3-cmd-2',
      label: 'Test collection endpoint with curl',
      command: 'curl -s "http://localhost:3000/v1/orders?status=paid&sort=newest&limit=10" | jq',
      notes: 'Verifies filtering, sorting, and cursor pagination response format.',
    },
  ],
  coreApisMarkdown: [
    '- Plural resource paths (`/v1/orders`): `GET` reads, `PUT`/`DELETE` are naturally safe to repeat, and `POST` uses `Idempotency-Key`.',
    '- Cursor pagination (`WHERE id < $cursor LIMIT $limitPlusOne`): Fast at any page depth without skipping or repeating rows.',
    '- Clear status codes: `200 OK`, `201 Created + Location`, `204 No Content`, `400 Bad Request`, `404 Not Found`, and `409 Conflict`.',
  ].join('\n'),
  workflowSteps: [
    {
      stepNumber: 1,
      title: 'Mount versioned resource routers (`/v1`)',
      detailMarkdown:
        'Group routes under `/v1/orders` so breaking changes later can live side-by-side at `/v2/orders` without breaking existing users.',
    },
    {
      stepNumber: 2,
      title: 'Validate query params & map `sort` with an allow-list',
      detailMarkdown:
        'Validate `limit` (`1..100`), optional `cursor`, and `status`, and convert `sort` using a fixed lookup object so raw user text never goes into SQL `ORDER BY`.',
      code: {
        id: '3.3-step-2',
        title: 'Safe query validation + sort lookup object',
        language: 'typescript',
        code: `import { z } from "zod";

const SORT_SQL = {
  newest: "created_at DESC, id DESC",
  amount_desc: "total_cents DESC, id DESC",
} as const;

export const ordersQuerySchema = z.object({
  status: z.enum(["pending", "paid", "cancelled"]).optional(),
  sort: z.enum(["newest", "amount_desc"]).default("newest"),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export function getOrderBySql(sort: "newest" | "amount_desc"): string {
  return SORT_SQL[sort];
}`,
        explanation:
          '- `SORT_SQL`: Hardcodes the only allowed SQL `ORDER BY` snippets so attackers cannot inject arbitrary SQL through `?sort=...`.\n- `ordersQuerySchema`: Uses Zod to guarantee `status` and `sort` match known words, and `z.coerce.number()` turns `?limit=10` (which arrives as text) into a whole number clamped between `1` and `100` (defaulting to `20`).\n- `getOrderBySql(sort)`: Safely translates `"newest"` or `"amount_desc"` into the exact SQL sorting text.',
      },
    },
    {
      stepNumber: 3,
      title: 'Protect `POST` endpoints with `Idempotency-Key`',
      detailMarkdown:
        'Save `(key, payloadText, statusCode, responseBody)` in Postgres/Redis so retrying the exact same request returns the original answer instead of creating a duplicate order.',
    },
    {
      stepNumber: 4,
      title: 'Keep `/v1` changes additive',
      detailMarkdown:
        'Only add optional fields inside `/v1`; save renames or removals for `/v2` and send a `Deprecation: true` header before turning `/v1` off.',
    },
  ],
  workingExamples: [
    {
      id: '3.3-ex-1',
      title: 'Idempotent POST + Clean 204 DELETE Endpoint',
      language: 'typescript',
      code: `import { Router } from "express";

export const v1OrdersRouter = Router();

v1OrdersRouter.post("/orders", async (req, res) => {
  const key = req.header("Idempotency-Key");
  if (!key) {
    res.status(400).json({ error: "Idempotency-Key header is required" });
    return;
  }

  const bodyText = JSON.stringify(req.body);
  const saved = await idempotencyRepo.findByKey(key);

  if (saved) {
    if (saved.bodyText !== bodyText) {
      res.status(409).json({ error: "Same key used with a different request body" });
      return;
    }
    res.status(saved.statusCode).json(saved.responseBody);
    return;
  }

  const order = await ordersRepo.create(req.body);
  const responseBody = { data: order };
  await idempotencyRepo.save({ key, bodyText, statusCode: 201, responseBody });

  res.status(201).location(\`/v1/orders/\${order.id}\`).json(responseBody);
});

v1OrdersRouter.delete("/orders/:id", async (req, res) => {
  const deleted = await ordersRepo.softDelete(req.params.id);
  if (!deleted) {
    res.status(404).end();
    return;
  }
  res.status(204).end();
});`,
      explanation:
        '- `req.header("Idempotency-Key")`: Requires the client to send a unique retry key (like a UUID) so the server can spot duplicate retries.\n- `saved = await idempotencyRepo.findByKey(key)`: Checks if this key already ran earlier.\n- `saved.bodyText !== bodyText`: Protects against accidental key reuse with different data by returning `409 Conflict`.\n- `res.status(saved.statusCode).json(saved.responseBody)`: Replays the exact original response if the retry has the same body—no second order created!\n- `res.status(201).location(...)`: Returns `201 Created` plus a `Location` header pointing to the new `/v1/orders/:id` URL.\n- `DELETE /orders/:id`: Returns `404` if nothing matched, or `204 No Content` with an empty body when deleted.',
    },
    {
      id: '3.3-ex-2',
      title: 'Simple Cursor Pagination Handler (fetch limit + 1)',
      language: 'typescript',
      code: `v1OrdersRouter.get("/orders", async (req, res) => {
  const parsed = ordersQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid query filters" });
    return;
  }

  const { limit, cursor } = parsed.data;
  const rows = await ordersRepo.listAfterCursor({ cursor, fetchCount: limit + 1 });

  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore ? data[data.length - 1].id : null;

  res.json({ data, pagination: { limit, nextCursor, hasMore } });
});`,
      explanation:
        '- `ordersQuerySchema.safeParse(req.query)`: Validates `limit`, `cursor`, `status`, and `sort` cleanly.\n- `fetchCount: limit + 1`: Asks the database for **one extra row** beyond what the user asked for.\n- `const hasMore = rows.length > limit`: If 21 rows came back when the user asked for 20, we know there is a next page without running a slow `COUNT(*)` query!\n- `rows.slice(0, limit)`: Trims off that extra 21st row before sending `data` to the client.\n- `nextCursor`: Uses the `id` of the last item returned so the next call passes `?cursor=...` to continue seamlessly.',
    },
  ],
  commonMistakes: [
    {
      mistake: 'Using `OFFSET` pagination for infinite scroll or high-volume endpoints.',
      fix: 'Use cursor (`WHERE id < $cursor LIMIT $limit + 1`) pagination so page 5,000 stays just as fast as page 1 without skipping/duplicating rows.',
    },
    {
      mistake: 'Putting `req.query.sort` directly inside SQL template strings (`ORDER BY ${req.query.sort}`).',
      fix: 'Always validate with Zod and map to a hardcoded `SORT_SQL` lookup table.',
    },
    {
      mistake: 'Replaying cached `Idempotency-Key` responses without verifying the payload matches.',
      fix: 'Store the original payload (or its hash) alongside the key and reject mismatched retries with `409 Conflict`.',
    },
  ],
  exercise: {
    id: '3.3-ex',
    title: 'Design a Versioned, Paginated, Idempotent Orders API',
    instructionsMarkdown:
      'Build `/v1/orders` endpoints supporting:\n1. `GET /v1/orders` with Zod-validated `status`, allow-listed `sort`, `limit` capped at 100, and keyset `cursor` returning `{ data, pagination: { limit, nextCursor, hasMore } }`.\n2. `POST /v1/orders` requiring `Idempotency-Key`, returning `201 + Location` on create and `409` if the same key is reused with different JSON.\n3. `DELETE /v1/orders/:id` returning `204` or `404`.',
    acceptanceChecklist: [
      'No action verbs appear in route paths',
      'Cursor query fetches limit + 1 rows to compute hasMore accurately',
      'Sort column uses a strict enum allow-list map',
      'Idempotency-Key replay returns original 201 JSON and rejects payload mismatch with 409',
      'DELETE returns 204 No Content with an empty body',
    ],
  },
};

export const RECIPE_4_2: RecipeLessonContent = {
  purposeMarkdown:
    'Turn business concepts into PostgreSQL tables with accurate column types, primary/foreign keys, 1:1 / 1:N / M:N relationships, and `NOT NULL`, `UNIQUE`, and `CHECK` constraints.',
  whenToUseMarkdown:
    'Use this modeling recipe whenever designing core app tables (users, settings, orders, line items) so Postgres itself blocks bad or orphaned data no matter which endpoint writes to it.',
  setupCommands: [
    {
      id: '4.2-cmd-1',
      label: 'Apply schema SQL file to local PostgreSQL',
      command: 'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f schema.sql',
      notes: 'ON_ERROR_STOP=1 stops right away if any table or rule has an error.',
    },
    {
      id: '4.2-cmd-2',
      label: 'Inspect created tables and foreign-key constraints',
      command: 'psql "$DATABASE_URL" -c "\\d+ order_items"',
    },
  ],
  coreApisMarkdown: [
    '- `GENERATED ALWAYS AS IDENTITY`: Gives each row a stable auto-numbered primary key ID.',
    '- `REFERENCES parent(id) ON DELETE RESTRICT | CASCADE`: Connects child rows to parents and controls what happens if a parent is deleted.',
    '- `PRIMARY KEY (order_id, product_id)`: Composite primary key on join tables to stop duplicate links.',
    '- `CHECK (expr)`: Enforces simple rules directly in storage (like `quantity > 0` or allowed statuses).',
  ].join('\n'),
  workflowSteps: [
    {
      stepNumber: 1,
      title: 'Pick exact data types for money and timestamps',
      detailMarkdown:
        'Store money as whole-number cents (`INTEGER`/`BIGINT`, never `FLOAT`) and use `TIMESTAMPTZ` for all dates and times.',
    },
    {
      stepNumber: 2,
      title: 'Model 1:1 and 1:N keys with safe delete rules',
      detailMarkdown:
        'Put `PRIMARY KEY` (or `UNIQUE`) on `1:1` foreign keys (`user_preferences.user_id`), omit `UNIQUE` on `1:N` foreign keys (`orders.user_id`), and use `ON DELETE RESTRICT` on money tables so order history is never erased by accident.',
    },
    {
      stepNumber: 3,
      title: 'Create M:N join tables with composite Primary Keys',
      detailMarkdown:
        'Never store comma-separated IDs inside one column; create a join table (`order_items`) holding both foreign keys plus relationship columns (`quantity`, `unit_price_cents`).',
      code: {
        id: '4.2-step-3',
        title: 'M:N join table with composite key and checks',
        language: 'sql',
        code: `CREATE TABLE order_items (
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  PRIMARY KEY (order_id, product_id)
);`,
        explanation:
          '- `order_id ... REFERENCES orders(id) ON DELETE CASCADE`: Links each line item to an order; deleting a draft order deletes its items too.\n- `product_id ... REFERENCES products(id) ON DELETE RESTRICT`: Links to a product and blocks deleting any product that has already been ordered.\n- `CHECK (quantity > 0)` & `CHECK (unit_price_cents >= 0)`: Stops negative quantities or negative prices from ever entering the database.\n- `PRIMARY KEY (order_id, product_id)`: Ensures the same product cannot appear twice as separate rows inside the same order.',
      },
    },
  ],
  workingExamples: [
    {
      id: '4.2-ex-1',
      title: 'Complete E-Commerce Schema (Users, 1:1 Settings, 1:N Orders, M:N Items)',
      language: 'sql',
      code: `BEGIN;

CREATE TABLE users (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1:1 relationship: user_id is both PK and FK so each user gets at most 1 row
CREATE TABLE user_preferences (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  marketing_opt_in BOOLEAN NOT NULL DEFAULT FALSE
);

-- 1:N relationship: one user can have many orders
CREATE TABLE orders (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'paid', 'cancelled')),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE products (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0)
);

-- M:N relationship: connects orders and products
CREATE TABLE order_items (
  order_id BIGINT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id BIGINT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  PRIMARY KEY (order_id, product_id)
);

COMMIT;`,
      explanation:
        '- `BEGIN; ... COMMIT;`: Runs the entire schema as one all-or-nothing transaction so half-created tables are never left behind on error.\n- `users`: Uses `GENERATED ALWAYS AS IDENTITY` for auto-increment IDs, `UNIQUE` on `email`, and `TIMESTAMPTZ` for timezone-safe creation time.\n- `user_preferences`: Uses `user_id` as its `PRIMARY KEY` to enforce a strict `1:1` link with `users`.\n- `orders`: Connects `1:N` to `users` with `ON DELETE RESTRICT` (so customer order history cannot be accidentally wiped) and restricts `status` via `CHECK`.\n- `products` & `order_items`: Stores prices as integer cents (`price_cents`) and uses a composite primary key `(order_id, product_id)` for the many-to-many link.',
    },
  ],
  commonMistakes: [
    {
      mistake: 'Using `FLOAT` or `DOUBLE PRECISION` for prices or wallet balances.',
      fix: 'Use `INTEGER` / `BIGINT` cents or `NUMERIC` so `0.1 + 0.2` rounding errors never happen.',
    },
    {
      mistake: 'Putting `ON DELETE CASCADE` on financial parent tables like `users -> orders`.',
      fix: 'Use `ON DELETE RESTRICT` on order/invoice tables so deleting a user cannot silently erase accounting history.',
    },
    {
      mistake: 'Storing comma-separated `product_ids` inside one text column instead of a join table.',
      fix: 'Always use an `order_items` join table so foreign keys verify every product ID and quantities sit neatly per item.',
    },
  ],
  exercise: {
    id: '4.2-ex',
    title: 'Author a Course Enrollment Relational Schema',
    instructionsMarkdown:
      'Write a PostgreSQL SQL schema modeling:\n1. `students` (`id`, unique `email`, `created_at` TIMESTAMPTZ).\n2. `student_profiles` (`1:1` with `students`, cascade on student delete).\n3. `courses` (`id`, unique `code`, `price_cents` >= 0).\n4. `enrollments` (`M:N` junction table between `students` and `courses`, preventing duplicate enrollments and tracking `status` in `("active", "completed", "dropped")`).',
    acceptanceChecklist: [
      'Uses TIMESTAMPTZ for timestamps and integer cents (not FLOAT) for money',
      '1:1 student_profiles enforces uniqueness on student_id',
      'M:N enrollments uses composite PRIMARY KEY (student_id, course_id)',
      'Foreign keys enforce ON DELETE RESTRICT where historical records matter',
      'CHECK constraints enforce price_cents >= 0 and valid enrollment statuses',
    ],
  },
};

export const RECIPE_5_3: RecipeLessonContent = {
  purposeMarkdown:
    'Prevent two simultaneous requests from corrupting shared PostgreSQL rows using atomic `UPDATE` checks, optimistic `version` tokens, or `SERIALIZABLE` retries.',
  whenToUseMarkdown:
    'Use atomic SQL updates for simple stock/balance subtraction, optimistic `version` checks for low-contention document/profile edits, and `SERIALIZABLE` + retry for multi-row business rules.',
  setupCommands: [
    {
      id: '5.3-cmd-1',
      label: 'Check current PostgreSQL transaction isolation level',
      command: 'psql "$DATABASE_URL" -c "SHOW default_transaction_isolation;"',
    },
    {
      id: '5.3-cmd-2',
      label: 'Inspect blocked/waiting locks during load testing',
      command: 'psql "$DATABASE_URL" -c "SELECT pid, state, wait_event_type, query FROM pg_stat_activity WHERE wait_event_type = \'Lock\';"',
    },
  ],
  coreApisMarkdown: [
    '- `SET LOCAL lock_timeout = \'2s\'`: Stops a transaction from hanging forever while waiting on a locked row.',
    '- `SELECT ... FOR UPDATE`: Locks specific rows inside a transaction until `COMMIT` or `ROLLBACK`.',
    '- `UPDATE ... SET version = version + 1 WHERE id = $1 AND version = $2`: Lock-free optimistic check (`rowCount === 0` means someone edited first).',
    '- SQL codes `"40001"` and `"40P01"`: Temporary conflict/deadlock codes you recover from with `ROLLBACK` and a quick retry.',
  ].join('\n'),
  workflowSteps: [
    {
      stepNumber: 1,
      title: 'Prefer one atomic SQL UPDATE for simple counters',
      detailMarkdown:
        'When subtracting stock or wallet money, put the rule right inside `WHERE`: `UPDATE inventory SET stock = stock - $1 WHERE sku = $2 AND stock >= $1`.',
    },
    {
      stepNumber: 2,
      title: 'Use `FOR UPDATE` in sorted ID order when multi-row locks are needed',
      detailMarkdown:
        'Set `SET LOCAL lock_timeout` first and always lock IDs in sorted order (`[...ids].sort()`) so two requests never deadlock waiting on each other.',
    },
    {
      stepNumber: 3,
      title: 'Use an optimistic `version` number for user edits',
      detailMarkdown:
        'Read `version` with no lock, send `WHERE id = $1 AND version = $2` on save, and return `409 Conflict` if `rowCount === 0`.',
    },
    {
      stepNumber: 4,
      title: 'Retry `SERIALIZABLE` conflicts after `ROLLBACK`',
      detailMarkdown:
        'Catch error codes `40001` (serialization conflict) and `40P01` (deadlock), run `ROLLBACK`, wait a tiny random delay, and run the transaction again.',
    },
  ],
  workingExamples: [
    {
      id: '5.3-ex-1',
      title: 'Optimistic Version Update (Lock-Free Edit Guard)',
      language: 'typescript',
      code: `export async function updateDocTitle(
  db: PgPool,
  docId: string,
  expectedVersion: number,
  nextTitle: string
): Promise<boolean> {
  const res = await db.query(
    \`UPDATE documents
     SET title = $1, version = version + 1
     WHERE id = $2 AND version = $3\`,
    [nextTitle, docId, expectedVersion]
  );

  return res.rowCount === 1;
}`,
      explanation:
        '- `expectedVersion`: The `version` number the user saw when they opened the edit screen.\n- `SET title = $1, version = version + 1`: Updates the title AND bumps the version at the same time.\n- `WHERE id = $2 AND version = $3`: Only succeeds if nobody else saved a newer version while this user was typing.\n- `res.rowCount === 1`: Returns `true` if our save won; returns `false` if another user saved first so our route can reply with `409 Conflict`.',
    },
    {
      id: '5.3-ex-2',
      title: 'Safe Serializable Transaction with Retry Helper',
      language: 'typescript',
      code: `function getPgErrorCode(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "code" in err) {
    return String((err as { code: unknown }).code);
  }
  return undefined;
}

export async function runSerializable(pool: PgPool, work: (client: PgClient) => Promise<void>) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
      await client.query("SET LOCAL lock_timeout = '2s'");
      await work(client);
      await client.query("COMMIT");
      return;
    } catch (err) {
      await client.query("ROLLBACK");
      const code = getPgErrorCode(err);
      if ((code === "40001" || code === "40P01") && attempt < 3) {
        await new Promise((r) => setTimeout(r, 30 * attempt));
        continue;
      }
      throw err;
    } finally {
      client.release();
    }
  }
}`,
      explanation:
        '- `getPgErrorCode(err)`: Safely reads `.code` from an unknown caught error without disabling TypeScript type checking.\n- `BEGIN ISOLATION LEVEL SERIALIZABLE`: Asks Postgres to guarantee concurrent transactions behave as if they ran one after another.\n- `SET LOCAL lock_timeout = \'2s\'`: Prevents waiting more than 2 seconds on a stuck lock.\n- `ROLLBACK` + `code === "40001" || code === "40P01"`: Undoes the failed attempt cleanly and retries up to 3 times if Postgres hit a temporary conflict or deadlock.\n- `finally { client.release(); }`: Always returns the DB connection back to the pool so connections never leak.',
    },
  ],
  commonMistakes: [
    {
      mistake: 'Enabling `SERIALIZABLE` isolation without adding a `40001` retry loop.',
      fix: 'Postgres intentionally aborts conflicting `SERIALIZABLE` transactions; wrap them in a retry helper so valid requests succeed cleanly.',
    },
    {
      mistake: 'Locking multiple rows in unsorted order (`[skuB, skuA]` vs `[skuA, skuB]`).',
      fix: 'Always sort IDs ascending (`[...ids].sort()`) before `SELECT ... FOR UPDATE` to prevent deadlocks.',
    },
    {
      mistake: 'Calling slow external HTTP APIs while holding a `FOR UPDATE` database lock.',
      fix: 'Run slow network calls outside the transaction so database rows stay locked for only a few milliseconds.',
    },
  ],
  exercise: {
    id: '5.3-ex',
    title: 'Implement Concurrent Seat Booking & Optimistic Profile Save',
    instructionsMarkdown:
      'Build two functions against PostgreSQL:\n1. `bookSeatsPessimistic(pool, seatIds, userId)` sorting `seatIds`, setting `SET LOCAL lock_timeout = \'2s\'`, locking via `FOR UPDATE`, ensuring all seats are free, and marking them booked atomically.\n2. `updateWorkspaceSettings(db, orgId, expectedVersion, patch)` using optimistic `version` CAS returning `409 Conflict` when stale.\n3. Wrap a multi-row scheduling rule inside a `40001`/`40P01` retry helper.',
    acceptanceChecklist: [
      'bookSeatsPessimistic sorts seatIds before locking to eliminate deadlocks',
      'SET LOCAL lock_timeout bounds lock waits inside the transaction',
      'Optimistic update returns false / 409 when rowCount === 0',
      'Retry wrapper calls ROLLBACK before retrying SQLSTATE 40001 / 40P01',
    ],
  },
};

export const RECIPE_5_5: RecipeLessonContent = {
  purposeMarkdown:
    'Create fast, low-overhead PostgreSQL indexes safely in production (`CREATE INDEX CONCURRENTLY`) and verify real speedups with `EXPLAIN (ANALYZE, BUFFERS)`.',
  whenToUseMarkdown:
    'Use this workflow whenever tables grow past a few thousand rows and queries start scanning whole tables (`Seq Scan`), sorting big lists, or polling small subsets of pending jobs.',
  setupCommands: [
    {
      id: '5.5-cmd-1',
      label: 'Measure buffer reads and scan strategy for a query',
      command: 'psql "$DATABASE_URL" -c "EXPLAIN (ANALYZE, BUFFERS) SELECT id, total_cents FROM orders WHERE tenant_id = 7 AND created_at > NOW() - INTERVAL \'7 days\';"',
    },
    {
      id: '5.5-cmd-2',
      label: 'Find unused indexes slowing down inserts and updates',
      command: 'psql "$DATABASE_URL" -c "SELECT relname, indexrelname, idx_scan FROM pg_stat_user_indexes ORDER BY idx_scan ASC LIMIT 20;"',
    },
  ],
  coreApisMarkdown: [
    '- `CREATE INDEX CONCURRENTLY`: Builds an index without freezing live `INSERT`/`UPDATE`/`DELETE` traffic.',
    '- Column order `(equality_col, sort_or_range_col)`: Exact-match columns go first so range scans stay sorted.',
    '- `WHERE predicate` (Partial Index): Indexes only the tiny active slice (`WHERE published_at IS NULL`), saving disk and RAM.',
    '- `INCLUDE (col1, col2)` (Covering Index): Copies extra columns into the index so Postgres can skip reading the main table (`Index Only Scan`).',
  ].join('\n'),
  workflowSteps: [
    {
      stepNumber: 1,
      title: 'Measure the current query plan first',
      detailMarkdown:
        'Run `EXPLAIN (ANALYZE, BUFFERS)` to record actual runtime and disk/cache buffer reads before adding any index.',
    },
    {
      stepNumber: 2,
      title: 'Order composite columns: exact match first, range/sort second',
      detailMarkdown:
        'Put equality filters (`tenant_id = $1`) before range/sort columns (`created_at DESC`) so the index narrows straight to one tenant and reads rows already sorted.',
      code: {
        id: '5.5-step-2',
        title: 'Online Composite + Covering & Partial Indexes',
        language: 'sql',
        code: `CREATE INDEX CONCURRENTLY idx_orders_tenant_created_cover
  ON orders (tenant_id, created_at DESC)
  INCLUDE (status, total_cents);

CREATE INDEX CONCURRENTLY idx_outbox_unpublished
  ON outbox_events (created_at ASC)
  WHERE published_at IS NULL;`,
        explanation:
          '- `CONCURRENTLY`: Builds the index in the background so users can keep creating orders while it builds.\n- `(tenant_id, created_at DESC)`: Groups all rows for one `tenant_id` together, already sorted newest-first.\n- `INCLUDE (status, total_cents)`: Stores `status` and `total_cents` inside the index itself so `SELECT status, total_cents` does not even have to open the main `orders` table.\n- `WHERE published_at IS NULL`: Makes the second index tiny by indexing **only** unpublished events instead of millions of old sent events.',
      },
    },
    {
      stepNumber: 3,
      title: 'Re-run `EXPLAIN (ANALYZE, BUFFERS)` and check `idx_scan`',
      detailMarkdown:
        'Confirm Postgres switches from `Seq Scan` to `Index Scan` or `Index Only Scan`, and remove unused indexes safely using `DROP INDEX CONCURRENTLY`.',
    },
  ],
  workingExamples: [
    {
      id: '5.5-ex-1',
      title: 'Measure, build index online, and check for broken indexes',
      language: 'sql',
      code: `-- 1. Inspect query BEFORE indexing
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, status, total_cents
FROM orders
WHERE tenant_id = 42 AND status = 'paid'
ORDER BY created_at DESC
LIMIT 20;

-- 2. Run CONCURRENTLY outside a BEGIN/COMMIT block!
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_orders_tenant_status_created
  ON orders (tenant_id, status, created_at DESC)
  INCLUDE (total_cents);

-- 3. Make sure no half-built INVALID index was left behind
SELECT relname AS index_name
FROM pg_class c
JOIN pg_index i ON i.indexrelid = c.oid
WHERE NOT i.indisvalid;`,
      explanation:
        '- Step 1 (`EXPLAIN (ANALYZE, BUFFERS)`): Runs the query and prints whether Postgres did a slow `Seq Scan` or fast `Index Scan` plus how many memory pages it read.\n- Step 2 (`(tenant_id, status, created_at DESC)`): Matches both equality columns (`tenant_id`, `status`) first, then walks `created_at DESC` already sorted so `LIMIT 20` stops immediately.\n- `INCLUDE (total_cents)`: Lets Postgres return `total_cents` straight from the index.\n- Step 3 (`WHERE NOT i.indisvalid`): Checks Postgres metadata because if `CREATE INDEX CONCURRENTLY` fails halfway, it leaves an unused `INVALID` index behind that you should drop and rebuild.',
    },
  ],
  commonMistakes: [
    {
      mistake: 'Running `CREATE INDEX` (without `CONCURRENTLY`) on a busy production table.',
      fix: 'Always use `CREATE INDEX CONCURRENTLY` outside a transaction block so live writes are not blocked.',
    },
    {
      mistake: 'Putting range columns first: `(created_at, tenant_id)` for `WHERE tenant_id = $1 AND created_at > $2`.',
      fix: 'Always put exact-match columns (`tenant_id`) before range/sort columns (`created_at DESC`).',
    },
    {
      mistake: 'Creating a full-table index on a boolean column (`is_active`).',
      fix: 'Use a partial index (`WHERE status = \'pending\'`) on rare states, or place the column inside a broader composite index.',
    },
  ],
  exercise: {
    id: '5.5-ex',
    title: 'Optimize Two Production Queries Without Write Bloat',
    instructionsMarkdown:
      'Given `invoices(id, org_id, status, due_at, total_cents)` with 20M rows:\n1. Design a composite + covering index (`CONCURRENTLY`) for `SELECT id, total_cents FROM invoices WHERE org_id = $1 AND due_at < $2 ORDER BY due_at ASC`.\n2. Design a partial index (`CONCURRENTLY`) for a worker polling `WHERE status = \'overdue\'` (2% of rows).\n3. Write the verification queries checking `EXPLAIN (ANALYZE, BUFFERS)` and `pg_stat_user_indexes`.',
    acceptanceChecklist: [
      'Uses CREATE INDEX CONCURRENTLY without wrapping in BEGIN/COMMIT',
      'Composite index places org_id before due_at and INCLUDEs total_cents',
      'Partial index filters WHERE status = \'overdue\'',
      'Includes EXPLAIN (ANALYZE, BUFFERS) verification and unused-index audit query',
    ],
  },
};

export const RECIPE_6_3: RecipeLessonContent = {
  purposeMarkdown:
    'Enforce deny-by-default authorization (`403 Forbidden`) and tenant-scoped database queries so users can never view or edit another customer’s record by changing a URL ID (IDOR protection).',
  whenToUseMarkdown:
    'Apply this pattern on every multi-user or multi-tenant endpoint (`GET`, `PATCH`, `DELETE`) that touches private records like orders, invoices, or documents.',
  setupCommands: [
    {
      id: '6.3-cmd-1',
      label: 'Type-check centralized authorization policies',
      command: 'npx tsc --noEmit',
    },
  ],
  coreApisMarkdown: [
    '- Trusted `actor` object (`{ userId, orgId, role }`): Comes ONLY from verified auth middleware—never from `req.body` or `req.query`.',
    '- Tenant-scoped DB query (`WHERE id = $1 AND org_id = $2`): Makes cross-tenant leaks impossible at the SQL layer.',
    '- Central policy function (`canPerformDocAction(actor, action, doc)`): Defaults to `false` (deny) unless every rule passes.',
  ].join('\n'),
  workflowSteps: [
    {
      stepNumber: 1,
      title: 'Read `userId` and `orgId` only from verified auth middleware',
      detailMarkdown:
        'Never trust `req.body.orgId` or `req.query.userId` when deciding if someone has permission.',
    },
    {
      stepNumber: 2,
      title: 'Filter by `orgId` inside every database lookup',
      detailMarkdown:
        'Pass `actor.orgId` into `findForTenant(docId, actor.orgId)` so guessing another company’s UUID returns `null` (`404 Not Found`).',
    },
    {
      stepNumber: 3,
      title: 'Run one central deny-by-default policy check',
      detailMarkdown:
        'Keep role checks, ownership checks, and document status checks (`"locked"`) in one clear function that returns `false` by default.',
      code: {
        id: '6.3-step-3',
        title: 'Simple deny-by-default document policy',
        language: 'typescript',
        code: `export type Role = "admin" | "editor" | "viewer";

export interface Actor {
  userId: string;
  orgId: string;
  role: Role;
}

export interface DocumentRecord {
  id: string;
  orgId: string;
  ownerId: string;
  status: "draft" | "published" | "locked";
}

export function canPerformDocAction(
  actor: Actor,
  action: "read" | "edit" | "delete",
  doc: DocumentRecord
): boolean {
  if (doc.orgId !== actor.orgId) return false;
  if (doc.status === "locked" && action !== "read" && actor.role !== "admin") return false;

  if (action === "read") return true;
  if (actor.role === "admin") return true;
  if (action === "edit") return actor.role === "editor" && doc.ownerId === actor.userId;
  if (action === "delete") return doc.ownerId === actor.userId && doc.status === "draft";

  return false;
}`,
        explanation:
          '- `doc.orgId !== actor.orgId`: First line immediately blocks access across different organizations.\n- `doc.status === "locked"`: Even an editor cannot edit or delete a locked document unless they are an `admin`.\n- `action === "read"`: Any user in the same organization can view the document.\n- `actor.role === "admin"`: Org admins can edit or delete any unlocked org doc.\n- `action === "edit"` / `"delete"`: Editors can edit their own docs, and owners can only delete `"draft"` docs.\n- `return false`: Every unknown case is denied by default.',
      },
    },
  ],
  workingExamples: [
    {
      id: '6.3-ex-1',
      title: 'IDOR-safe route handler pairing tenant SQL + policy check',
      language: 'typescript',
      code: `export async function patchDocumentHandler(req: AuthRequest, res: Response) {
  const actor = req.actor!;
  const doc = await docsRepo.findForTenant(req.params.docId, actor.orgId);

  if (!doc) {
    res.status(404).json({ error: "Document not found" });
    return;
  }

  if (!canPerformDocAction(actor, "edit", doc)) {
    res.status(403).json({ error: "You do not have permission to edit this document" });
    return;
  }

  const updated = await docsRepo.updateTitle(doc.id, actor.orgId, req.body.title);
  res.status(200).json({ data: updated });
}`,
      explanation:
        '- `const actor = req.actor!`: Uses the verified user and `orgId` attached by auth middleware—not client-sent IDs.\n- `docsRepo.findForTenant(req.params.docId, actor.orgId)`: Queries Postgres with `WHERE id = $1 AND org_id = $2`.\n- `if (!doc) return 404`: Returns `404` whether the doc does not exist OR belongs to another company, so attackers cannot even confirm another tenant’s ID exists.\n- `if (!canPerformDocAction(...)) return 403`: Checks role, ownership, and `"locked"` status before saving.\n- `docsRepo.updateTitle(doc.id, actor.orgId, ...)`: Passes `actor.orgId` again during the update as defense-in-depth.',
    },
  ],
  commonMistakes: [
    {
      mistake: 'Checking only `requireRole("editor")` at the router level on `PATCH /docs/:id`.',
      fix: 'Always load the row scoped to `actor.orgId` and verify ownership + document status inside your policy function.',
    },
    {
      mistake: 'Using random UUIDv4 primary keys as a substitute for permission checks.',
      fix: 'Never treat a hard-to-guess ID as security; always check tenant and ownership on the server.',
    },
    {
      mistake: 'Reading `req.body.orgId` or `req.query.userId` when checking permissions.',
      fix: 'Always get `userId` and `orgId` strictly from the verified session or JWT.',
    },
  ],
  exercise: {
    id: '6.3-ex',
    title: 'Harden a Multi-Tenant Invoice Endpoint Against IDOR',
    instructionsMarkdown:
      'Write:\n1. `findInvoiceForOrg(db, invoiceId, orgId)` requiring `orgId` in the SQL `WHERE` clause.\n2. `assertInvoicePolicy(actor, action, invoice)` denying cross-tenant access, allowing `"admin"` full org scope, and restricting `"member"` deletion to own `"draft"` invoices only (deny by default).\n3. `DELETE /v1/invoices/:id` returning `404` when absent/cross-tenant and `403` when policy denies.',
    acceptanceChecklist: [
      'SQL lookup binds both invoiceId and verified actor.orgId',
      'Policy defaults to deny and blocks cross-tenant access',
      'ABAC condition prevents non-admin deletion of finalized/paid invoices',
      'Handler never trusts orgId or userId from req.body or req.query',
    ],
  },
};
