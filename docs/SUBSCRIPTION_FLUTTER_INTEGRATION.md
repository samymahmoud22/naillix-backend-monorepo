# Flutter subscription flow

1. GET /api/v1/plans?role=patient or role=doctor. Show the localized name and interval. Display the server's decimal price. Disable purchase when isPriceConfirmed is false or the interval is none.
2. GET /api/v1/subscriptions/me with the access token. Use features for presentation and convert UTC periods into local time for display. Show upcoming periods independently.
3. POST /api/v1/subscriptions/checkout with planCode, method and requestKey. Persist the UUID for retries. Open checkoutUrl through the hosted checkout experience. Treat a null URL as a reason to refresh payment state.
4. On resume, GET /api/v1/payments/:ref and refresh membership. The redirect supplies no entitlement. Show pending while waiting for confirmation and contact support for a captured payment without a matching period.
5. POST /api/v1/subscriptions/renew with subscriptionId from renewableId, method and a new requestKey. POST /api/v1/subscriptions/cancel with the intended period ID to preserve access until its end.
6. Load owned references from /api/v1/billing/payment-methods. PUT paymentMethodId to /api/v1/subscriptions/me/payment-method. Use receiptId from GET /api/v1/subscriptions/history to download /api/v1/billing/invoices/:id/pdf with authorization.

A 409 calls for refreshing membership and the catalog. Reuse the existing reference on a connection timeout. An expired or canceled period should display its actual paid-through time.
