# Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Ownership**: Every document in `profiles`, `clients`, `items`, `invoices`, and `invoices/{invoiceId}/lineItems` MUST belong to the authenticated, email-verified user (`userId == request.auth.uid`).
2. **PII Isolation**: User profile documents at `/users/{userId}` and PII-bearing records (`clients`, `profiles`) are strictly private to their owner (`request.auth.uid == userId`). No blanket `isSignedIn()` reads or lists are permitted.
3. **Referential Integrity on Invoice Create**: An invoice cannot be created unless both its referenced `clientId` and `profileId` exist in Firestore and belong to `request.auth.uid`.
4. **Master Gate on Subcollections**: A line item in `/invoices/{invoiceId}/lineItems/{lineItemId}` can only be read or mutated if the parent `/invoices/{invoiceId}` exists and is owned by `request.auth.uid`.
5. **Immutable Identity & Timestamps**: `userId` / `uid`, invoice creator attribution (`createdByUid`, `createdByEmail`, `createdByName`), and `createdAt` can never change after creation; `createdAt` on create and `updatedAt` / `lastActiveAt` on create/update must equal `request.time`.
6. **Strict Schema & Bounds**: Shadow/ghost fields are rejected via `keys().hasAll(...) && keys().hasOnly(...)` on create and `affectedKeys().hasOnly(...)` on update. Every string has an explicit `.size()` ceiling and every document ID passes `isValidId()`.
7. **Workspace Presence Isolation**: Documents in `/workspacePresence/{presenceId}` contain zero PII (no email/phone), can only be read by active members of `ownerId`, and can only be written by `request.auth.uid == presenceId` with server-enforced `lastActiveAt == request.time` and role matching their verified membership (`owner` vs `manager`/`staff`).

## 2. The "Dirty Dozen" Payloads (Must Return PERMISSION_DENIED)
1. **Identity Spoofing on Profile Create**: `{ "userId": "victim_uid", "name": "Fake Co", ... }` as `attacker_uid`.
2. **Shadow Field Injection on Client Create**: Valid client payload plus `"isAdmin": true`.
3. **Shadow Field Injection on Update**: Update client `name` while injecting `"role": "superadmin"`.
4. **Cross-Tenant Client Read**: `get /clients/{victimClientId}` as `attacker_uid`.
5. **Unfiltered List Scraping**: `list /invoices` without `where('userId', '==', auth.uid)`.
6. **Orphaned Invoice Create**: Create invoice referencing a `clientId` owned by another user or non-existent.
7. **Unverified Email Write**: Authenticated token with `email_verified: false` attempting `create /items/item1`.
8. **ID Poisoning**: Creating `/clients/<200-char-invalid-id-with-spaces>` violating `isValidId()`.
9. **Denial-of-Wallet Oversized String**: Creating `/items/item1` with a 5,000-char `name` (> 160 maxLength).
10. **Immutable Field Tampering**: Updating `/invoices/inv1` to change `userId`, `createdByName`, or `createdAt`.
11. **Forged Client Timestamp**: Creating `/clients/c1` with a backdated `createdAt` instead of `request.time`.
12. **Value Poisoning & Presence Role Spoofing**: Updating `/invoices/inv1` with `status: "hacked_status"`, or writing `/workspacePresence/{attackerUid}` with `role: "owner"` inside another owner's `ownerId`.
