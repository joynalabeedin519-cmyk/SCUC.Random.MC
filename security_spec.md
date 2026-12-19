# scucrandommc Security Specification (Phase 0 TDD)

## 1. Data Invariants

1. **Admin Center Isolation**: Only verified administrators (`isAdmin()`) may read, list, update, or delete `/reports`, `/banned_users`, `/moderation_logs`, and `/admins`, or modify `/platform_settings/{configId}`. Normal authenticated or anonymous users receive `PERMISSION_DENIED`.
2. **Primary Owner Protection**: The bootstrapped owner (`joynalabeedin519@gmail.com` with `email_verified == true`) always holds `isAdmin()` privileges even before `/admins/{uid}` is seeded.
3. **Anonymous Safety Reporting (Create-Only)**: Any visitor may submit a new document to `/reports/{reportId}` ONLY with `status == 'pending'`, strictly bounded fields (`transcript.size() <= 40`, `note.size() <= 500`), valid IDs, and `createdAt == request.time`. They cannot read, list, update, or delete any report.
4. **Public Platform Config (Read-Only for Users)**: `/platform_settings/config` is readable by clients so maintenance mode, announcement banners, age gate, and profanity filter rules apply immediately. Writes are restricted strictly to `isAdmin()`.
5. **Immutable Audit Ledger**: `/moderation_logs/{logId}` records require `adminUid == request.auth.uid`, `adminEmail == request.auth.token.email`, `createdAt == request.time`, and cannot be modified or deleted after creation.
6. **Terminal Report States**: Once a report reaches `action_taken` or `dismissed`, non-owner updates are rejected. Admins may update status only through explicit allowlisted keys.

## 2. The "Dirty Dozen" Payloads (All MUST Return PERMISSION_DENIED)

1. Normal user attempts `list` on `/reports`.
2. Normal user attempts `get` on `/reports/{reportId}`.
3. Normal user attempts to create `/reports/{reportId}` with `status: "dismissed"` (state skipping).
4. Normal user attempts to create `/reports/{reportId}` with shadow field `isAdminApproved: true`.
5. Normal user attempts to create `/reports/{reportId}` with spoofed timestamp `createdAt: "2020-01-01T00:00:00Z"`.
6. Normal user attempts to create `/admins/{uid}` to self-escalate to `owner`.
7. Unverified email spoofing `joynalabeedin519@gmail.com` (`email_verified: false`) attempts `list` on `/banned_users`.
8. Normal user attempts `update` on `/platform_settings/config` to disable `maintenanceMode`.
9. Normal user attempts `create` on `/banned_users/{banId}`.
10. Normal user attempts `list` on `/moderation_logs`.
11. Admin attempts `update` on `/moderation_logs/{logId}` (violates immutability).
12. Attacker injects a 500-character junk string as `{reportId}` path variable or submits a `transcript` array exceeding 40 items.
