# Subscription requirements matrix

| Catalog family | Eligible role | EGP monthly | EGP yearly | Access built into this release |
|---|---|---:|---:|---|
| naillix_free | Patient | Free | Free | Browse eligible doctors, request appointments, preview own scan |
| naillix_plus | Patient | 199 | 1,790 | Full report and PDF for an owned eligible scan when the Plus report policy is enabled |
| naillix_pro | Doctor | 599 | 5,390 | Practice eligibility subject to verification, account status and resource checks |

The four prices are design candidates. Initial inspection found isPriceConfirmed false for all four and for ai_report_single at EGP 149. The separate report checkout remains blocked. The free catalog entry describes baseline access and never creates a payment. Consultation fees remain separate.

Paid codes end in monthly or yearly. A catalog row supplies the role, names, interval, decimal price, currency and availability. The Egyptian provider path accepts EGP. Other currencies fail closed. User-facing feature codes come from the approved access policy. The marketing text stored by the seed includes options such as unlimited scans and priority responses whose operational limits remain undecided.

Sources include the extracted mobile patient and doctor purchase sections 9 and 10, outcomes 14, cancellation 16, yearly plans 17 and the web checkout, settings, billing and report variants on pages 2 through 5. The yearly screen shows a saving label, while billing uses the stored annual amount. [Requirements and screen mapping](REQUIREMENTS_TRACEABILITY.md) · [Open decisions](MISSING_REQUIREMENTS.md).
