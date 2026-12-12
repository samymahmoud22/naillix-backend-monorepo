# Administrative refunds

A verified, active administrator can request a sandbox refund against a captured payment. Supply the amount in integer EGP minor units and a fresh UUID per decision. The database serializes access to the payment, checks remaining principal and reserves at most one in-flight refund. A repeated key returns the original operation. Reusing a key for a different amount or payment returns a conflict.

An authenticated inquiry on the original capture confirms the cumulative amount. A timeout leaves an open reservation for inquiry. An unexpected external total requires review. Kiosk methods are excluded. Provider partial refunds depend on the merchant integration. [Paymob refund policy and API](https://developers.paymob.com/paymob-docs/developers/manage-payment-apis/refund).

Live refund execution, cancellation percentages, late-payment compensation and settlement adjustments require business approval. A late capture alone does not authorize a refund.
