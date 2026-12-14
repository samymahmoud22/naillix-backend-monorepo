# RBAC & Resource Permissions Matrix — Naillix Backend

---

## 1. Global Guard Execution Order (Deny-by-Default)

1. **`AuthRateLimitGuard`** — Redis atomic fixed-window throttling (`@AuthRateLimit()`).
2. **`JwtAuthGuard`** — Required on all routes unless marked `@Public()`. Validates HS256 signature, `iss`, `aud`, `exp`, Redis revocation (`jti`, `sid`, `user_before`), live DB `users.status` (`suspended` -> `403`, `deleted` -> `401`), `emailVerifiedAt`, and active `refresh_tokens` session.
3. **`RolesGuard`** — Enforces `@Roles(...)` (`patient`, `doctor`, `admin`).
4. **`VerifiedDoctorGuard`** — Enforces `@RequireVerifiedDoctor()` (`role === 'doctor' && verificationStatus === 'verified'`).
5. **`ActiveSubscriptionGuard`** — Enforces `@RequireActiveSubscription(...planPrefixes)` (`status IN ('active','canceled') && currentPeriodEnd > NOW()`).

---

## 2. Role Capability Matrix

| Capability / Action | Guest | Patient | Doctor (Pending) | Doctor (Verified + Pro) | Admin |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Public health & auth routes (`@Public()`) | ✅ | ✅ | ✅ | ✅ | ✅ |
| `GET /auth/me`, `PATCH /users/me*`, `DELETE /users/me` | ❌ (401) | ✅ (Own only) | ✅ (Own only) | ✅ (Own only) | ✅ (Own only) |
| Patient notification toggles | ❌ (401) | ✅ | ✅ | ✅ | ✅ |
| Doctor notification toggles (`consultationRequests`, `patientMessages`, `settlementUpdates`) | ❌ (401) | ❌ (403) | ✅ | ✅ | ❌ (403) |
| Admin notification toggles (`adminAlerts`) | ❌ (401) | ❌ (403) | ❌ (403) | ❌ (403) | ✅ |
| Doctor clinical practice (`@RequireVerifiedDoctor` + `@RequireActiveSubscription('naillix_pro')`) | ❌ (401) | ❌ (403) | ❌ (403) | ✅ | ❌ (403) |
| Cross-user resource access (`AuthorizationPolicyService.assertSelfOrAdmin`) | ❌ (401) | ❌ (403) | ❌ (403) | ❌ (403) | ✅ |
| Generic shared-resource helper (`assertParticipant`) | ❌ (401) | ✅ (Assigned) | ❌ | ✅ (Assigned) | ✅ |
| Phase 09 clinical notes, rating or room access | ❌ (401) | Own visit, action-specific | ❌ clinical writes/room | Assigned visit, action-specific | ❌ (403) |
| Platform administration (`@Roles('admin')`) | ❌ (401) | ❌ (403) | ❌ (403) | ❌ (403) | ✅ |

---

## 3. Account Lifecycle Status Matrix

| `users.status` | `emailVerifiedAt` | Login | Token Refresh | Protected APIs |
| :--- | :--- | :---: | :---: | :---: |
| `active` | Set | ✅ | ✅ | ✅ |
| `active` | `null` | ❌ (403 `EMAIL_NOT_VERIFIED`) | ❌ (401) | ❌ (403) |
| `suspended` | Any | ❌ (403) | ❌ (403 + revokes sessions) | ❌ (403) |
| `deleted` (`deletedAt != null`) | Any | ❌ (401) | ❌ (401) | ❌ (401) |

## Settlement permissions

Doctor finance routes require the authenticated owner, verification and Pro. Administrative role alone grants no settlement permissions. SETTLEMENT_REVIEWERS permits reads and CSV exports, SETTLEMENT_APPROVERS permits approval and review holds, and SETTLEMENT_OPERATORS permits a dispatch request only. No grant enables external transfers. [Contract](DOCTOR_SETTLEMENTS_MODULE.md).
