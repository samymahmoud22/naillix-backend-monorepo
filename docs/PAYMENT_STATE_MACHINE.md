# Payment transitions

| Observed evidence | Ledger effect | Booking effect |
|---|---|---|
| Checkout reservation | pending | Existing hold |
| Provider response uncertain | pending with intention_unknown | Existing hold, inquiry required |
| Processing at provider | Preserve prior ledger state | None |
| Definitive failed attempt | failed, audit transaction ID | None |
| First matching final capture | successful, capture ID, receipt | Conditional transition to pending |
| Verified capture after cancellation, expiry or slot replacement | successful, capture_without_reservation | No activation or automatic refund |
| Replay of the same captured transaction | Same capture, one receipt | One transition |
| Inconsistent evidence after capture | Retain capture and review reason | No extra entitlement |
| Partial refund verified on original | successful, cumulative refunded amount | Shared access gate excludes refunded transactions |
| Full refund verified | refunded | Shared access gate excludes refunded transactions |

Provider attempts and local reservation expiration have independent lifetimes. A failed attempt may later be followed by a verified successful attempt on the same order. Legacy cancelled records and the existing processing enum remain readable. An expired local hold alone cannot attest a provider cancellation.
