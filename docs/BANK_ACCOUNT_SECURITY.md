# Bank destination protection

The supported input is the Egyptian IBAN already represented in the doctor profile. The [Central Bank of Egypt format](https://www.cbe.org.eg/en/payment-systems-and-services/payment-systems/iban) and [checksum guidance](https://www.cbe.org.eg/en/financial-literacy/financial-tools/iban-validator) describe 29 characters and the Mod 97 check. The API expects uppercase EG and 27 digits without spaces.

The verified Pro owner supplies their current password for each change. The server verifies the existing password hash, then rechecks the account and password hash under lock. OAuth-only users need an approved alternate step-up method. Unauthorized roles and extra fields are rejected. No separate holder name, bank name, credential or identity document is collected.

AES-256-GCM uses a dedicated 32-byte key, random 12-byte nonce and authenticated doctor UUID. The versioned envelope includes the tag. Only last4 is shown. The response explicitly reports ownershipVerified=false. Format and password checks cannot establish ownership of the bank account. Production onboarding requires verified account ownership and a managed key rotation and recovery procedure.

An outstanding batch blocks destination replacement. Its bankRef stores a SHA-256 fingerprint of the encrypted snapshot. Approval and dispatch compare that reference against the current profile. The fingerprint is unsuitable for submitting a real transfer. Store keys outside Git and logs. Keep bank fields and currentPassword out of telemetry. A missing key disables writes. The audit event records the actor and target with no account number. Cooling-off periods, a verification provider and production enrollment remain open.
