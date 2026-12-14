# Subscription API

The catalog is public. Member routes use the authenticated patient or doctor from the access token. Administrator routes require the platform management permission. The API prefix is `/api/v1`.

| Method and route | Input | Result |
|---|---|---|
| GET /plans | Optional role patient or doctor | Active catalog with price, confirmation flag, currency, interval and enabled feature codes |
| GET /plans/:code | Stable plan code | One active plan |
| POST /subscriptions/checkout | planCode, method, requestKey | Payment reference, status and nullable hosted checkout URL |
| GET /subscriptions/me | Member JWT | Current and prepaid periods, pendingReference, renewableId and feature codes |
| GET /subscriptions/history | page from 1 and limit from 1 to 100 | Own periods in reverse chronological order with price snapshot and owned receipt ID |
| POST /subscriptions/renew | subscriptionId, method, requestKey | Hosted checkout for the same plan and interval |
| POST /subscriptions/cancel | subscriptionId and optional reason cost, unused or other | Period and cancellation timestamp |
| PUT /subscriptions/me/payment-method | paymentMethodId | Current period and owned reference |
| GET /admin/plans | Optional role filter | Paid catalog including disabled entries |
| PATCH /admin/plans/:code | isActive or priceEgp as a decimal string | Updated catalog entry and audit record |

The server returns 400 for invalid or extra fields, 401 for missing authentication, 403 for role mismatch, 404 for an unknown or inaccessible reference, 409 for incompatible period, price or state and 503 for unavailable provider configuration. The existing payment history also covers failed and pending attempts. Invoice metadata and PDF access use the payment owner's JWT. [Payment API](PAYMENTS_MODULE.md).

The plan administrator may disable future sales or propose a new price. Editing the price clears confirmation. A separate commercial approval process must establish confirmed prices. A production feature editor, subscription overrides and provider enrollment require further approval.
