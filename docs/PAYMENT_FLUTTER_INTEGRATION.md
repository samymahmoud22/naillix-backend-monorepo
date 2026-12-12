# Flutter checkout and billing

Create a reservation and keep its consultationId and hold deadline. Generate one requestKey UUID for the selected method and reservation. POST those three fields to /api/v1/payments/checkout using the patient access token. Open checkoutUrl in the hosted checkout flow. Keep the local reference across process or network interruptions.

On return or app resume, GET /api/v1/payments/:ref. Show pending, failed, successful or refunded using server state. Refresh the appointment separately for doctor acceptance and access. A successful capture with a cancelled or expired booking needs support. When checkoutUrl is null, refresh status and avoid opening a second intention.

Page payment history and receipts using page and limit. Download receipt PDFs with authenticated API requests. Send no PAN, CVV, prices, completion flags or provider tokens to the API. Present saved methods using only the display metadata returned by the billing endpoints.
