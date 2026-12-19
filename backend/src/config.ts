import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().min(1),
  DATABASE_SSL: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  BOOTSTRAP_SECRET: z.string().min(32).max(256).optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  STATIC_DIR: z.string().default('../../'),
  // Requests per minute per client address. Shared office NAT is accounted for by a larger budget;
  // per-account failed-login lockout remains the independent brute-force control.
  RATE_LIMIT_MAX_PER_MINUTE: z.coerce.number().int().min(30).max(100000).default(120),
  // Number of reverse-proxy hops in front of this API that are trusted to set X-Forwarded-For.
  // 0 = direct serving: X-Forwarded-For is ignored. 1 = one platform load balancer (Render).
  // Strict digits only: true, *, negative, fractional or other text is rejected at startup.
  TRUST_PROXY_HOPS: z.string().regex(/^[0-3]$/, 'TRUST_PROXY_HOPS must be a single digit from 0 to 3').default('0').transform(Number),
  // Content-Security-Policy mode. Enforce is the default and blocks unauthorized scripts. report-only keeps the
  // same policy but only reports violations; use it only for a short staging diagnosis. Disabling CSP is not an option.
  CSP_MODE: z.enum(['enforce', 'report-only']).default('enforce'),
  FINANCIAL_WRITES_ENABLED: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  PRODUCTION_APPROVAL: z.enum(['true', 'false']).default('false').transform((v) => v === 'true')
});

export const config = schema.parse(process.env);
