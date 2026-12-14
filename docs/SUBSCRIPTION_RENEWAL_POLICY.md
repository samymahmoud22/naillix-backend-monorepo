# Manual renewal

The current membership response supplies renewableId when renewal is available. Send that ID, an enabled payment method and a fresh UUID to POST /subscriptions/renew. The server reloads the latest period and the confirmed current price of the same plan.

An early renewal reserves the next period at the existing end. A later renewal starts at confirmation. Each UTC calendar increment preserves the start time and clamps the day to the last valid day of the target month. January 31 becomes February 28 or 29. February 29 becomes February 28 in a non-leap renewal year. Each subsequent period uses its own start date.

A paid future period blocks further advances. A canceled period cannot be renewed. A new purchase becomes possible after access expires. A decline preserves earlier paid time. Saved-method selection stores an owned reference only. Automatic charges remain PENDING_CONFIGURATION and PENDING_BUSINESS_APPROVAL. Consent, payment-provider support, retry policy and plan changes require approval.
