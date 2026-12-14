# Entitlement permissions

| Principal | Available | Additional requirements |
|---|---|---|
| Public | Active subscription catalog and details | Plan discovery only |
| Active patient | doctor.browse, appointment.request, scan.preview | Own account, booking rules, separate consultation payment |
| Patient with eligible Plus | report.full and report.pdf | Own eligible scan and enabled Plus policy |
| Patient with an individually unlocked scan | Full report and PDF for that scan | Existing owner and medical safety checks |
| Active verified doctor with eligible Pro | doctor.discovery, doctor.booking, doctor.consultations, doctor.messaging, doctor.linked_scan | Availability, relationship, consultation payment, state and time-window checks where applicable |
| Expired Pro or unverified doctor | Account and permitted onboarding functions | Restricted practice requires current Pro and verification |
| Suspended account | Authenticated access blocked | Account status takes priority |
| Administrator | Catalog availability, proposed prices, payment investigation | Administrator role and platform permission |

A subscription never establishes a clinical relationship. A free patient can book a consultation separately. Check the existing [care policy](CONSULTATIONS_MODULE.md) and [chat rules](CHAT_MODULE.md) for participant-specific restrictions.
