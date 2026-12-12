# Merchant sandbox acceptance

Status **PENDING_CONFIGURATION**. All merchant-specific checks below require a provisioned Egyptian test account and its enabled rails.

1. In a private test environment set PAYMOB_MODE=sandbox, PAYMOB_API_KEY, PAYMOB_SECRET_KEY, PAYMOB_PUBLIC_KEY, PAYMOB_HMAC_SECRET, PAYMOB_OWNER_ID, PAYMOB_MERCHANT_ID and the enabled integration IDs. Use test credentials. Keep secrets outside source control.
2. Set PAYMOB_CALLBACK_URL to the HTTPS-accessible /api/v1/payments/paymob/webhook on the sandbox deployment. Verify public callback routing and query redaction.
3. Create a synthetic patient with a billing phone and an unexpired priced reservation. Open the hosted checkout returned by the API. Use the merchant's approved test instrument and complete the test challenge.
4. Compare the dashboard, internal reference, receipt and provider transaction ID. Verify received HMAC, EGP amount, sandbox mode, payment capture, booking transition and replay behavior.
5. Exercise a decline, late callback, missed callback recovered by inquiry and an authorized partial and full sandbox refund on an eligible rail. Record identifiers and outcomes in the restricted acceptance log.
6. Verify token callback configuration and merchant consent requirements before enabling token enrollment.
