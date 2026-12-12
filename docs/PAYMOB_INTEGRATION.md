# Paymob Egypt integration

The adapter targets the Egyptian Intention API v1 and Unified Checkout. An enabled, method-specific merchant integration ID selects the rail. Bank card, mobile wallet, Aman, Masary and valU each use their configured identifier. Merchant availability is PENDING_CONFIGURATION. The application has no generic fallback to a kiosk or another merchant.

| Server exchange | Credential and use |
|---|---|
| POST accept.paymob.com/v1/intention/ | Secret key with Token authentication. Send integer EGP minor units, method integration, billing data, expiry, callback and local special_reference. |
| eg.checkout.paymob.com | Return a hosted URL with the public key and per-intention client secret. |
| POST /api/auth/tokens | Exchange the server API key for a short-lived inquiry credential. |
| GET /api/acceptance/transactions/{id} | Retrieve a transaction using the authenticated inquiry credential. |
| POST /api/ecommerce/orders/transaction_inquiry | Retrieve the most recent attempt for an order or merchant reference. |
| POST /api/acceptance/void_refund/refund | Submit a bounded sandbox refund on the original transaction. Re-inquire before updating the ledger. |

The transaction callback and card-token callback have separate authentication contracts. The saved-method endpoints manage existing references. Merchant token enrollment, consent, token custody and activation remain pending. [Create an intention](https://developers.paymob.com/paymob-docs/developers/intention-apis/create-intention) · [Unified Checkout URL](https://developers.paymob.com/paymob-docs/developers/checkout-experiences/affordability-widget) · [Transaction inquiry](https://developers.paymob.com/paymob-docs/developers/transaction-inquiry-apis/by-transaction-id) · [Order inquiry](https://developers.paymob.com/paymob-docs/developers/transaction-inquiry-apis/transaction-inquiry/by-order-id-or-reference) · [Refunds](https://developers.paymob.com/paymob-docs/developers/manage-payment-apis/refund) · [Card-token enrollment](https://developers.paymob.com/paymob-docs/developers/pay-with-saved-cards/create-card-token).
