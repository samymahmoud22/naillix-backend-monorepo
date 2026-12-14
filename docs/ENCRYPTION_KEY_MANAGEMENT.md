# Encryption & Key Management — Naillix Backend

| Protected Data | Algorithm | Key Source | Nonce / Tag | Notes |
|---|---|---|---|---|
| Doctor Payout IBAN (`doctor_profiles.payout_bank_iban_enc`) | AES-256-GCM | `BANK_ENCRYPTION_KEY` (64 hex chars / 32 bytes) | Unique 12-byte random IV + 16-byte auth tag | Blank key disables bank writes; only masked last4 exposed in API |
| FCM Device Tokens (`device_registrations.token_ciphertext`) | AES-256-GCM | SHA-256 domain-derived from `DATA_ENCRYPTION_KEY` | Unique 12-byte random IV + 16-byte auth tag | Indexed by SHA-256 `token_hash`; only masked `tokenPreview` exposed |
| Admin MFA TOTP Secrets (`admin_mfa_credentials.secret_ciphertext`) | AES-256-GCM | SHA-256 domain-derived (`naillix:admin-mfa:`) from `DATA_ENCRYPTION_KEY` | Unique 12-byte random IV + 16-byte auth tag | Versioned `v1:iv:tag:ct` format supports future key rotation |
| Passwords | Argon2id | Per-password random salt | Memory/time cost configurable | Plaintext never stored or logged |
| Refresh Tokens, OTPs, Invitation Tokens, MFA Recovery Codes | SHA-256 / Argon2id | High-entropy random tokens | N/A | Stored strictly as one-way hashes |

## Key Rotation Strategy
- Ciphertexts carry an explicit version prefix (`v1:`), allowing dual-key decryption during controlled key rotation migrations (`v1` decrypt -> `v2` re-encrypt) without downtime.
