# Consultation payment flow

1. Booking creates a pending_payment consultation, fee snapshot and hold deadline. Patient checkout locks the account and owned booking, verifies availability and commits the payment reference and initiation event.
2. One server request creates an intention outside the database transaction. A lost response retains the original reference. A retry with the same key can recover the hosted URL from Redis while the reservation is eligible.
3. The customer completes hosted checkout. Flutter refreshes the payment from the API.
4. The server verifies the processed callback, queries Paymob and compares merchant, integration, order, transaction, amount, currency and environment.
5. Under database locks, a verified capture records the payment and receipt and moves an eligible reservation to pending for doctor acceptance. A late capture creates a receipt and financial review item. An expired or rebooked slot stays unavailable.
6. Consultation, video and chat use the existing verified-payment, time and participant policies. A partial or full refund removes the positive unrefunded-payment condition.
