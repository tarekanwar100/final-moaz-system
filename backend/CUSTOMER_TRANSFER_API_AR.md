# Customer Account Transfer API — Batch 27

## Purpose
Ports the legacy `PostingEngine.createCustomerTransfer` behavior to the centralized PostgreSQL backend. This is an account-to-account customer transfer, not an external remittance and not a vault transfer.

## Endpoint
`POST /api/v1/customer-transfers`

Requires an authenticated session, `transactions.create`, CSRF validation, `x-office-id`, and an `Idempotency-Key` header.

Example body:
```json
{
  "fromCustomerId": "UUID",
  "toCustomerId": "UUID",
  "fromCurrency": "USD",
  "toCurrency": "TND",
  "amountMinor": 10000,
  "rate": "3.1000000000",
  "commissionMinor": 500,
  "businessDate": "2026-12-17",
  "note": "تحويل بين حسابين",
  "overrideNegative": false,
  "overrideReason": "",
  "fxOverride": false,
  "fxOverrideReason": ""
}
```

`rate` means units of `toCurrency` per one unit of `fromCurrency`. Same-currency transfers require rate 1. `amountMinor`, `receivedMinor`, and commission are integer minor units. The converted amount uses integer arithmetic and half-up rounding, based on the currencies' configured minor units.

## Legacy posting semantics retained
- Sender customer movement: `-amountMinor` in the source currency.
- Receiver customer movement: `+receivedMinor` in the destination currency.
- Commission movement: `-commissionMinor` against the sender in the office local currency.
- The transfer does not create vault or bank movements.
- For cross-currency transfers, the reference rate is the ratio of the two manually maintained market mid-rates (buy/sell average) against the office local currency when available.
- The office currency position check is based on active vault and bank balances less positive customer-held balances, matching the legacy `officePositionFromRows` model.
- Customer-balance and office-position overrides require separate explicit reasons and are audited.

## Read endpoint
`GET /api/v1/customer-transfers/:id` returns the posted transfer details within the selected office.

## Atomicity and controls
The document, detail row, customer movements, audit event, and idempotency response are written in one PostgreSQL transaction. Customer rows are locked in stable UUID order. The API rejects future business dates and dates already closed by cash closing.

## Migration
`008_customer_transfers.sql` creates the detail table and adds read/create permissions for office administrators and accountants.

## Validation status
This patch has not been run against PostgreSQL and no migration has been applied. The full backend build and the agreed end-to-end test phase remain pending.
