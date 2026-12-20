import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { financialWritesAreEnabled, isFinancialWriteRequest } from './financial-write-gate.js';
import { checkDatabase, pool } from './db.js';
import { registerAuthRoutes } from './auth-routes.js';
import { registerFinancialRoutes } from './financial-routes.js';
import { registerReadRoutes } from './read-routes.js';
import { registerInvoiceRoutes } from './invoice-routes.js';
import { registerCustomerRoutes } from './customer-routes.js';
import { registerVaultTransferRoutes } from './vault-transfer-routes.js';
import { registerBankTransferRoutes } from './bank-transfer-routes.js';
import { registerReceivablesReversalReconciliationRoutes } from './receivables-reversal-reconciliation-routes.js';
import { registerRatesRoutes } from './rates-routes.js';
import { registerCashClosingRoutes } from './cash-closing-routes.js';
import { registerOperationsReadRoutes } from './operations-read-routes.js';
import { registerCustomerTransferRoutes } from './customer-transfer-routes.js';
import { registerExchangeInterofficeRoutes } from './exchange-interoffice-routes.js';
import { registerOfficeAssetRoutes } from './office-asset-routes.js';
import { registerReportRoutes } from './report-routes.js';
import { trustProxyWarning } from './trust-proxy-warning.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const staticRoot = path.resolve(here, config.STATIC_DIR);

if (config.NODE_ENV === 'production' && !config.DATABASE_SSL) {
  throw new Error('DATABASE_SSL must be enabled in production');
}

const app = Fastify({
  logger: { level: config.LOG_LEVEL },
  // Trust exactly TRUST_PROXY_HOPS proxy hops for X-Forwarded-For (0 = ignore it). Fastify 5 treats a plain
  // number as fail-closed, so the hop count is applied as a function: an address is trusted only while its
  // position counted from the socket is below the hop count. Render adds one hop, so the client address is the
  // right-most X-Forwarded-For entry; client-supplied leading entries are never used.
  trustProxy: config.TRUST_PROXY_HOPS > 0 ? (_address: string, hop: number) => hop < config.TRUST_PROXY_HOPS : false,
  bodyLimit: 1_048_576
});

// Startup warning for hop counts that trust more proxies than a single load balancer adds. The value is not changed.
const proxyTrustWarning = trustProxyWarning(config.TRUST_PROXY_HOPS);
if (proxyTrustWarning) app.log.warn(proxyTrustWarning);

// Reject cross-origin state changes. Browser requests must match the exact origin serving this API;
// requests without Origin (non-browser clients) still rely on session + CSRF token checks.
const expectedOriginScheme = config.NODE_ENV === 'production' ? 'https' : 'http';
app.addHook('onRequest', async (request, reply) => {
  if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return;
  const origin = request.headers.origin;
  if (typeof origin !== 'string' || origin.length === 0) return;
  const host = request.headers.host;
  if (typeof host === 'string' && host.length > 0 && origin === `${expectedOriginScheme}://${host}`) return;
  return reply.code(403).send({ error: { code: 'ORIGIN_REJECTED', message: 'مصدر الطلب غير مسموح' } });
});

// Static files are served from an allowlist only. A manual deployment may point
// STATIC_DIR at the project root, and that must never expose backend source,
// migrations, documentation, tests or verification material over HTTP.
// The frontend uses hash routing, so no server-side SPA fallback paths are needed.
const PUBLIC_STATIC_PATHS = new Set([
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/sw.js',
  '/version.json'
]);
const PUBLIC_STATIC_PREFIXES = ['/assets/', '/shared/'];
function isPublicStaticPath(requestUrl: string): boolean {
  let pathname: string;
  try {
    pathname = decodeURIComponent(requestUrl.split('?', 1)[0] ?? '');
  } catch {
    return false;
  }
  // Reject backslashes and any residual percent-encoding (double-encoding),
  // then normalize so /assets/../backend collapses before the allowlist check.
  if (pathname.includes('\\') || pathname.includes('%')) return false;
  const normalized = path.posix.normalize(pathname);
  if (PUBLIC_STATIC_PATHS.has(normalized)) return true;
  return PUBLIC_STATIC_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}
app.addHook('onRequest', async (request, reply) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') return;
  const pathname = request.url.split('?', 1)[0] ?? '';
  if (pathname.startsWith('/api/') || pathname === '/healthz' || pathname === '/readyz') return;
  if (isPublicStaticPath(request.url)) return;
  return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'المسار غير موجود' } });
});

// Fail closed: all state-changing API endpoints are blocked until both independent release
// switches are explicitly enabled after owner approval and production acceptance.
app.addHook('preHandler', async (request, reply) => {
  if (!isFinancialWriteRequest(request.method, request.url)) return;
  if (financialWritesAreEnabled(config.FINANCIAL_WRITES_ENABLED, config.PRODUCTION_APPROVAL)) return;
  return reply.code(503).send({ error: { code: 'FINANCIAL_WRITES_DISABLED', message: 'الكتابة المالية متوقفة حتى اعتماد بيئة التشغيل' } });
});

// Content-Security-Policy: scripts and styles only from this origin. Inline script, eval and inline event
// handler attributes are blocked. Inline style attributes are still allowed (style-src 'unsafe-inline') because
// the interface sets them in markup; see CSP_MIGRATION_PLAN_AR.md for the plan to remove that concession.
// upgrade-insecure-requests is intentionally omitted so local http testing keeps working behind the platform TLS.
const CONTENT_SECURITY_POLICY = {
  useDefaults: false,
  reportOnly: config.CSP_MODE === 'report-only',
  directives: {
    defaultSrc: ["'self'"],
    baseUri: ["'self'"],
    objectSrc: ["'none'"],
    frameAncestors: ["'none'"],
    formAction: ["'self'"],
    scriptSrc: ["'self'"],
    scriptSrcAttr: ["'none'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:'],
    fontSrc: ["'self'", 'data:'],
    connectSrc: ["'self'"],
    manifestSrc: ["'self'"],
    workerSrc: ["'self'"]
  }
};
await app.register(helmet, { contentSecurityPolicy: CONTENT_SECURITY_POLICY });
await app.register(rateLimit, { max: config.RATE_LIMIT_MAX_PER_MINUTE, timeWindow: '1 minute' });
await registerAuthRoutes(app);
await registerFinancialRoutes(app);
await registerInvoiceRoutes(app);
await registerCustomerRoutes(app);
await registerVaultTransferRoutes(app);
await registerBankTransferRoutes(app);
await registerReceivablesReversalReconciliationRoutes(app);
await registerRatesRoutes(app);
await registerCashClosingRoutes(app);
await registerOperationsReadRoutes(app);
await registerCustomerTransferRoutes(app);
await registerExchangeInterofficeRoutes(app);
await registerOfficeAssetRoutes(app);
await registerReportRoutes(app);
await registerReadRoutes(app);

app.get('/healthz', async () => ({ ok: true, service: 'maadh-exchange-api' }));
app.get('/api/v1/meta', async () => ({
  service: 'maadh-exchange-api',
  apiVersion: 'v1',
  deploymentMode: 'cloud-centralized',
  financialWritesEnabled: financialWritesAreEnabled(config.FINANCIAL_WRITES_ENABLED, config.PRODUCTION_APPROVAL),
  implementedWriteRoutes: ['cash_receipt', 'cash_payment', 'invoice_cash', 'invoice_bank', 'invoice_credit', 'vault_transfer_same_currency', 'bank_transfer_internal_same_currency', 'customer_invoice_receipt_local_currency', 'financial_document_reversal', 'bank_reconciliation', 'exchange_rate_management', 'cash_closing', 'cash_closing_read', 'bank_reconciliation_read', 'customer_account_transfer_same_or_cross_currency', 'cash_balance_mixed_currency_exchange', 'inter_office_cash_send_receive_cancel_return', 'currency_exchange_read', 'inter_office_transfer_read', 'vault_and_bank_account_management', 'office_settings_read_update', 'office_currency_catalog_read', 'dashboard_summary_read', 'account_balances_report', 'financial_movements_report', 'financial_movements_export', 'daily_document_summary'],
  productionApproval: config.PRODUCTION_APPROVAL
}));
app.get('/readyz', async (_request, reply) => {
  try {
    await checkDatabase();
    return { ok: true, database: 'connected' };
  } catch (error) {
    requestLog(error);
    return reply.code(503).send({ ok: false, database: 'unavailable' });
  }
});

function requestLog(error: unknown): void {
  app.log.error({ err: error }, 'Readiness check failed');
}

// The existing vanilla frontend is served by the same origin as the API.
// API routes will be mounted under /api/v1 before the static fallback is enabled.
await app.register(fastifyStatic, {
  root: staticRoot,
  prefix: '/',
  index: ['index.html'],
  decorateReply: true,
  wildcard: false
});

app.setNotFoundHandler(async (request, reply) => {
  if (request.url.startsWith('/api/')) {
    return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'المسار غير موجود' } });
  }
  return reply.sendFile('index.html');
});

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'Shutting down');
  await app.close();
  await pool.end();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

try {
  await app.listen({ host: config.HOST, port: config.PORT });
} catch (error) {
  app.log.error(error);
  await pool.end();
  process.exit(1);
}
