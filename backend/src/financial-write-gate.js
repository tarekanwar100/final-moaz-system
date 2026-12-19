/**
 * Fail-closed gate for state-changing API requests.
 * Only identity/bootstrap and customer/user master-data endpoints are exempt.
 * Every other API mutation is treated as financial or operationally sensitive.
 */
const NON_FINANCIAL_MUTATION_PATHS = [
  /^\/api\/v1\/setup\/bootstrap$/,
  /^\/api\/v1\/auth\/(?:login|logout|change-password)$/,
  /^\/api\/v1\/users(?:\/[^/]+\/deactivate)?$/,
  /^\/api\/v1\/customers$/,
  /^\/api\/v1\/customers\/[^/]+$/,
  /^\/api\/v1\/customers\/[^/]+\/deactivate$/
];

/** @param {string} method @param {string} requestUrl */
export function isFinancialWriteRequest(method, requestUrl) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase())) return false;
  const path = requestUrl.split('?', 1)[0] ?? '';
  if (!path.startsWith('/api/v1/')) return false;
  return !NON_FINANCIAL_MUTATION_PATHS.some((pattern) => pattern.test(path));
}

/** @param {boolean} financialWritesEnabled @param {boolean} productionApproval */
export function financialWritesAreEnabled(financialWritesEnabled, productionApproval) {
  return financialWritesEnabled && productionApproval;
}
