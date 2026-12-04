<div align="center">

# BioLockDB

### Biometric-Gated Row-Level Access Control System

**Your data. Under your control.**

![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520.19-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-4169E1?logo=postgresql&logoColor=white)
![WebAuthn](https://img.shields.io/badge/WebAuthn-SimpleWebAuthn%2013%20%2F%2014-6E40C9)

</div>

BioLockDB is a step-up authentication and row-level access control system for sensitive records. It combines **WebAuthn device verification** with **PostgreSQL Row-Level Security (RLS)**: before a protected record is returned, the person signed in must prove, on a device registered to their account, that they are present. The database itself decides which rows each request may see.

The reference implementation ships with a banking-transactions dataset. The access model does not depend on that domain and applies equally to other sensitive records, such as patient files.

> [!NOTE]
> BioLockDB is an academic and portfolio project that runs locally. It is not production-ready and has not had an independent security review. See [Security considerations and limitations](#19-security-considerations-and-limitations).

---

## Table of contents

1. [Introduction](#biolockdb)
2. [Problem statement](#2-problem-statement)
3. [Proposed solution](#3-proposed-solution)
4. [Key features](#4-key-features)
5. [User roles and permissions](#5-user-roles-and-permissions)
6. [System architecture](#6-system-architecture)
7. [Technology stack](#7-technology-stack)
8. [Application modules](#8-application-modules)
9. [How BioLockDB works: the complete access workflow](#9-how-biolockdb-works-the-complete-access-workflow)
10. [Database design](#10-database-design)
11. [Security implementation](#11-security-implementation)
12. [Screenshots and application preview](#12-screenshots-and-application-preview)
13. [Project folder structure](#13-project-folder-structure)
14. [Installation and setup](#14-installation-and-setup)
15. [Environment variables](#15-environment-variables)
16. [Database setup and migrations](#16-database-setup-and-migrations)
17. [Running the application](#17-running-the-application)
18. [Testing and verification](#18-testing-and-verification)
19. [Security considerations and limitations](#19-security-considerations-and-limitations)
20. [Future scope](#20-future-scope)
21. [Contributors](#21-contributors)
22. [License](#22-license)

---

## 2. Problem statement

Traditional Role-Based Access Control (RBAC) decides whether a user may access a resource from the role assigned to them. However, an authenticated session alone cannot guarantee that the authorized person is physically present when highly sensitive information is accessed.

This leaves a security gap, particularly in environments such as hospitals, where sensitive patient information must be protected against unauthorized access, session misuse (an unlocked workstation or a stolen session token) and credential compromise (a leaked or guessed password).

## 3. Proposed solution

**BioLockDB** is a biometric step-up authentication and row-level database access control system. It combines WebAuthn device verification with PostgreSQL Row-Level Security.

- **Fresh device verification per protected read.** A password session is not enough to open a protected record. Each read requires a new WebAuthn verification on an authenticator registered to the same account.
- **Authorization enforced in the database.** Users, roles, record classifications, approvals and single-use authorizations are checked by PostgreSQL policies and functions, not only by the API or the browser.
- **Every decision recorded.** Granted and denied attempts are written to an append-only audit log.

**How WebAuthn verification works.** At registration, the user's authenticator (a passkey, Windows Hello, Touch ID, a phone or a security key) creates a key pair and gives BioLockDB only the **public key**. At verification time, BioLockDB sends a random challenge. The authenticator confirms the user locally, with a fingerprint, face recognition, a PIN or another method the device supports, and signs the challenge with the private key. The server checks that signature against the stored public key.

> **BioLockDB never receives or stores biometric data.** Fingerprint and face matching happens entirely on the user's device. The database holds only public keys, signature counters and authenticator metadata.

---

## 4. Key features

| Area | Highlights |
| --- | --- |
| **Step-up verification** | WebAuthn with user verification required, limited to the signed-in user's own authenticators. Each verification issues a single-use authorization that is bound to one record, lasts about 60 seconds and is bound to the authenticator that produced it. |
| **Tiered classifications** | Records are `public`, `normal`, `sensitive` or `highly_sensitive`, and each tier has its own approval and verification rules (see [Roles and permissions](#5-user-roles-and-permissions)). |
| **Access requests** | Users request access with a reason. Administrators approve (with an optional expiry), reject or revoke. Highly sensitive approvals are single-use and expire within 24 hours. |
| **Database-enforced security** | FORCE ROW LEVEL SECURITY on every application table. A restricted application role that cannot bypass RLS. Transaction-local security context. Hardened `SECURITY DEFINER` functions and guard triggers. |
| **Audit and monitoring** | An append-only audit log covering reads, sign-ins, decisions, role and status changes, classification changes, customer assignments and authenticator changes. An admin security-monitoring dashboard built only from recorded events. |
| **Administration** | User management, customer-account assignment, record management (create, edit, reclassify, delete) with step-up for protected changes, request review, and a searchable audit log. |
| **Data minimisation** | List, search and metadata endpoints never return record contents. Audit entries never contain record contents. Biometric data never leaves the device. |
| **Interface** | A responsive React interface with light and dark themes (following the system setting by default), activity charts, accessible components and a mobile navigation drawer. |

---

## 5. User roles and permissions

### Roles

| Capability | Standard user | Administrator |
| --- | :---: | :---: |
| Register publicly and sign in | ✓ (registration creates standard users) | Created by another administrator, or promoted (see [setup](#step-7-create-the-first-administrator)) |
| Browse record **metadata** | Records of their assigned customer accounts, plus `public` records | All records |
| Open `public` and `normal` records | Their own scope (every read is audited) | ✓ (audited) |
| Open `sensitive` and `highly_sensitive` records | Approved request **and** fresh device verification | Fresh device verification only |
| Request access, and track or cancel their requests | ✓ | – |
| Approve, reject or revoke requests | – | ✓ |
| Register, rename and remove their own authenticators | ✓ (adding or removing needs the current password) | ✓ |
| Manage users, roles, status and authenticator resets | – | ✓ |
| Assign customer accounts to users | – | ✓ |
| Create, edit, reclassify and delete records | – | ✓ (protected changes need fresh device verification) |
| View audit log and security monitoring | Own activity only | Everything |

PostgreSQL triggers prevent administrators from changing their own role or status and always keep at least one active administrator.

### Record classifications

| Classification | Standard user (assigned owner) | Administrator |
| --- | --- | --- |
| `public` | Readable by any signed-in user | Readable |
| `normal` | Readable directly. Every read is audited. | Readable. Audited. |
| `sensitive` | Needs an approved request **and** a fresh device verification for every read | Fresh device verification for every read |
| `highly_sensitive` | As `sensitive`, but the approval is **single-use** and expires within **24 hours** | Fresh device verification for every read |

Creating a protected record needs no verification. Editing its contents, deleting it, or **lowering** its classification requires the administrator's own fresh device verification. Raising a classification does not.

---

## 6. System architecture

```mermaid
flowchart TB
    subgraph Browser["Browser · React 19 + Vite"]
        UI["Pages and components<br/>React Router, axios"]
        WA["@simplewebauthn/browser<br/>navigator.credentials"]
    end

    AUTH(["Authenticator on the user's device<br/>passkey · Windows Hello · Touch ID · security key<br/>biometric / PIN check happens here"])

    subgraph API["Express 5 API · Node.js"]
        MW["authenticate middleware<br/>JWT check + user reloaded from DB"]
        ROUTES["Routes: auth · dashboard · records · access<br/>users · admin · webauthn"]
        WAS["WebAuthn service<br/>@simplewebauthn/server<br/>single-use challenges"]
        TX["withUserTransaction<br/>sets app.user_id / app.user_role<br/>transaction-local"]
    end

    subgraph PG["PostgreSQL 18"]
        RLS["Row-Level Security<br/>FORCE RLS on every table"]
        FN["SECURITY DEFINER functions<br/>issue / consume / classify authorization"]
        TRG["Guard and audit triggers"]
        LOG[("access_logs<br/>append-only")]
        DATA[("users · records · access_requests<br/>webauthn_credentials · biometric_tokens<br/>customer_accounts")]
    end

    UI -- "REST /api + Bearer JWT" --> MW
    MW --> ROUTES --> TX
    TX -- "as restricted role biolock_app" --> RLS
    RLS --> DATA
    FN --> DATA
    TRG --> LOG

    UI -. "step-up: request options" .-> WAS
    WAS -. "challenge" .-> WA
    WA -. "challenge to sign" .-> AUTH
    AUTH -. "signature" .-> WA
    WA -. "signed assertion" .-> WAS
    WAS -. "issue single-use authorization" .-> FN
    UI -. "POST /records/:id/access<br/>X-Biometric-Authorization" .-> ROUTES
```

Solid arrows show ordinary API requests. Dotted arrows show the WebAuthn step-up flow, which runs only before a protected read or a protected administrative change.

**Key design decisions**

- **The database is the authority.** The API connects as `biolock_app`, a role with no superuser rights and no `BYPASSRLS`, and refuses to start if its role has either. RLS policies use the user ID and role that the API sets **per transaction** from the server-verified session. The role claimed in a JWT is never trusted, and the user row is reloaded on every request.
- **Metadata and contents are separated.** Lists and searches read `record_catalog`, a metadata-only view with no `record_data` column. Record contents are readable only through the `records` table policy.
- **One authorization, one read.** The step-up authorization is consumed in the same transaction in which the RLS policy checks it. If the read is refused, the transaction rolls back and the authorization is not used up.

---

## 7. Technology stack

Versions are the ones installed from the lock files at the time of writing.

| Layer | Technology | Purpose |
| --- | --- | --- |
| Frontend | **React 19.3**, **React Router 7.18**, **Vite 8.3** | Single-page application, routing, dev server and build |
| Frontend | **@simplewebauthn/browser 14.0** | WebAuthn registration and authentication ceremonies in the browser |
| Frontend | **axios 1.21**, **lucide-react 1.69** | HTTP client and icons |
| Frontend | Plain **CSS** with design tokens | Layout, light and dark themes, responsive design (no CSS framework) |
| Backend | **Node.js** (≥ 20.19 or ≥ 22.12, as required by Vite 8; developed on 24.11) | Runtime |
| Backend | **Express 5.3**, **cors**, **dotenv** | REST API, CORS, configuration |
| Backend | **@simplewebauthn/server 13.3** | WebAuthn option generation and response verification |
| Auth | **jsonwebtoken 9** (HS256), **bcrypt 6** (cost 12) | Session tokens and password hashing |
| Database | **PostgreSQL 18** (developed on 18.6), **pg 8.23** | Data, RLS, PL/pgSQL functions, triggers |
| Database | Extensions **pgcrypto**, **citext** | Cryptographic helpers, case-insensitive usernames and emails |
| Tooling | **ESLint 10**, **Prettier 3** | Frontend linting and formatting |

No Docker setup is included. The services run directly on the host.

---

## 8. Application modules

### Standard user

| Page | Route | What it does |
| --- | --- | --- |
| Overview | `/dashboard` | Records in scope, approvals ready to use, recently opened records, recent activity, authenticator status |
| Record explorer | `/records` | Metadata search by record name or customer ID prefix, with filters for classification, category and access state |
| Record detail | `/records/:id` | Access state, request access, **Verify and open**, and the protected contents after verification |
| Access requests | `/dashboard/requests` | Request status (pending, approved, rejected, revoked, cancelled, expired, used) and cancellation |
| Access history | `/dashboard/history` | The user's own audited access events |
| Security settings | `/security` | Register, rename and remove WebAuthn authenticators |
| Profile | `/profile` | Name and email, account details, and the appearance setting (System, Light or Dark) |

### Administrator

| Page | Route | What it does |
| --- | --- | --- |
| Overview | `/admin` | Account and record totals, requests awaiting review, a 14-day chart of granted and denied decisions, classification breakdown, recent events |
| Users | `/admin/users` | Create users and administrators, edit, change role, disable or enable, reset authenticators |
| Customer assignments | `/admin/customers` | Assign customer accounts (and therefore their records) to users |
| Records | `/admin/records` | Create, edit, reclassify and delete records. Protected contents are loaded and saved only after device verification. |
| Access requests | `/admin/requests` | Review, approve with an expiry (1 h to 30 days; at most 24 h for highly sensitive), reject or revoke, with a note to the requester |
| Audit log | `/admin/audit` | Filter by user, record ID, event type, decision, verification status and date range |
| Security monitoring | `/admin/security` | Failed sign-ins, failed device verifications, repeated denials (3 or more in 24 h), authenticator and privileged changes, authorization usage. Built only from recorded events, with no risk scores. |

**Shared:** sign-in and registration with password rules, record search in the top bar, notifications (pending requests for administrators, recent request updates for users), a light/dark theme toggle, an error boundary and a not-found page.

### REST API

All endpoints are under `/api`. Except `GET /health`, `POST /auth/register` and `POST /auth/login`, every endpoint requires `Authorization: Bearer <token>`.

| Area | Endpoints |
| --- | --- |
| Health | `GET /health` |
| Auth | `POST /auth/register`, `POST /auth/login`, `GET /auth/me`, `POST /auth/logout` |
| Dashboard | `GET /dashboard` |
| Records | `GET /records`, `GET /records/categories`, `GET /records/:id/status`, `GET /records/:id` (public and normal), `POST /records/:id/access` (protected; header `X-Biometric-Authorization`); admin: `POST /records`, `PUT /records/:id`, `DELETE /records/:id` |
| Access requests | `POST /access/request`, `GET /access/requests`, `GET /access/requests/:id`, `POST /access/requests/:id/cancel`, `GET /access/history`; admin: `PATCH /access/requests/:id` |
| WebAuthn | `GET /webauthn/credentials`, `POST /webauthn/register/options` (password required), `POST /webauthn/register/verify`, `PATCH /webauthn/credentials/:id`, `DELETE /webauthn/credentials/:id`, `POST /webauthn/authenticate/options`, `POST /webauthn/authenticate/verify` |
| Users | admin: `GET /users`, `POST /users`, `PUT /users/:id`, `PATCH /users/:id/status`, `DELETE /users/:id/authenticators`; `GET /users/:id` (admin or self); `PATCH /users/:id/profile` (self) |
| Administration (admin only) | `GET /admin/overview`, `GET /admin/security`, `GET /admin/customer-accounts`, `PATCH /admin/customer-accounts/:customerId`, `GET /admin/audit/logs`, `GET /admin/audit/actions` |

---

## 9. How BioLockDB works: the complete access workflow

The sequence below follows a standard user opening a `sensitive` record. Each step names the code or database object that enforces it.

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant B as Browser (React)
    participant A as Authenticator (device)
    participant S as Express API
    participant D as PostgreSQL (RLS)

    U->>B: Sign in (username/email + password)
    B->>S: POST /auth/login
    S->>D: lookup_app_user() · bcrypt compare
    S-->>B: JWT (HS256, 2 h)

    U->>B: Browse records
    B->>S: GET /records
    S->>D: SELECT … FROM record_catalog (metadata only, scoped by RLS context)
    S-->>B: Metadata list, no contents

    U->>B: Open a protected record
    B->>S: GET /records/:id/status
    S->>D: app_has_valid_approval(), pending request?
    S-->>B: approval_required · pending · verification_required

    Note over U,D: If approval is required: POST /access/request → an administrator approves (PATCH /access/requests/:id)

    U->>B: Verify and open
    B->>S: POST /webauthn/authenticate/options
    S->>D: Re-check approval, load the user's own credentials
    S-->>B: Challenge (single-use, 120 s) + allowCredentials
    B->>A: navigator.credentials.get()
    A->>U: Fingerprint / face / PIN (on device)
    A-->>B: Signed assertion
    B->>S: POST /webauthn/authenticate/verify
    S->>S: Verify signature, challenge, origin, RP ID, user verification
    S->>D: issue_record_authorization() re-checks account, authenticator, scope, approval
    D-->>S: Store SHA-256 hash, expires in 60 s
    S-->>B: Raw single-use authorization

    B->>S: POST /records/:id/access + X-Biometric-Authorization
    S->>D: consume_record_authorization() (single use, same user, same record, unexpired)
    S->>D: SELECT … FROM records (RLS: assignment + approval + fresh authorization)
    alt All checks pass
        D-->>S: Row
        S->>D: Audit: sensitive_record_read · verified · granted
        S-->>B: Record contents
    else Any check fails
        S->>D: Roll back, audit the denial with its verification status
        S-->>B: 403 with the reason
    end
```

**Step by step**

1. **Sign in.** `POST /api/auth/login` checks the bcrypt hash and returns a JWT signed with HS256 (2 hours by default). Sign-in is rate-limited, and failures are audited.
2. **Explore metadata.** `GET /api/records` reads `record_catalog`, a view with no contents column. Standard users see `public` rows and rows of their assigned customer accounts. Administrators see all rows.
3. **Select a protected record.** `GET /api/records/:id/status` reports the access state. If no valid approval exists, the user submits a request with a reason of at least 10 characters, and an administrator reviews it.
4. **Role and record-level checks.** On every request the `authenticate` middleware verifies the JWT and **reloads the user from PostgreSQL**, so role changes and deactivation take effect immediately. Each query runs inside a transaction whose `app.user_id` and `app.user_role` settings come from that row.
5. **Fresh WebAuthn verification.** `POST /api/webauthn/authenticate/options` refuses a standard user without a valid approval. It returns a challenge with `userVerification: "required"` and `allowCredentials` limited to the user's registered authenticators.
6. **Server-side validation.** `POST /api/webauthn/authenticate/verify` takes the challenge out of single-use storage and verifies the signature, origin, RP ID and user-verification flag. It then updates the signature counter. Attempts are rate-limited to 20 per 5 minutes per user.
7. **Short-lived, single-use authorization.** The server generates 32 random bytes. The `issue_record_authorization()` function re-checks the account, the authenticator's ownership, the record's classification, the customer assignment and the approval, then stores **only the SHA-256 hash** with a 60-second lifetime (the database clamps any requested lifetime to 15–120 s). The browser receives the raw value.
8. **Database enforcement.** `POST /api/records/:id/access` sends the authorization in the `X-Biometric-Authorization` header. `consume_record_authorization()` accepts it once, only for the same user and record, only while unexpired, and only if it is bound to an authenticator. For `highly_sensitive` records it also uses up the single-use approval. The `records` RLS policy then requires the assignment, the approval and this fresh authorization.
9. **Return only on success.** If PostgreSQL returns no row, the transaction rolls back, so the authorization and approval are not used up, and the API answers `403`.
10. **Audit.** Granted reads are logged as `sensitive_record_read` with status `verified`. A denial records why: `expired` for an authorization that timed out; `failed` for a missing, malformed, forged, replayed, other-user or wrong-record one; or `verified` with decision `denied` when the device check passed but the policy still refused.

Administrators follow the same steps 5 to 10 without needing an approval. They also need a fresh verification to edit protected contents, delete a protected record or lower a classification.

### Access request lifecycle

```mermaid
stateDiagram-v2
    [*] --> pending: user submits (reason ≥ 10 chars)
    pending --> approved: admin approves (optional expiry)
    pending --> rejected: admin rejects
    pending --> cancelled: user cancels
    approved --> revoked: admin revokes
    approved --> expired: expiry passes (derived)
    approved --> used: highly sensitive read consumed it (derived)
    rejected --> [*]
    cancelled --> [*]
    revoked --> [*]
```

`expired` and `used` are derived from `expires_at` and `consumed_at`. They are not stored as statuses. The `access_requests_guard` trigger ensures that only administrators decide requests, never on their own requests, and that a decided request cannot be decided again.

---

## 10. Database design

```mermaid
erDiagram
    users ||--o{ webauthn_credentials : registers
    users ||--o{ access_requests : submits
    users ||--o{ biometric_tokens : receives
    users ||--o{ customer_accounts : "is assigned"
    customer_accounts ||--o{ records : "owns (by customer_id)"
    records ||--o{ access_requests : "is requested"
    records ||--o{ biometric_tokens : "is authorized"
    webauthn_credentials ||--o{ biometric_tokens : "binds"
    users ||--o{ access_logs : "acts or is target"

    users {
        bigint id PK
        citext username "unique, case-insensitive"
        citext email
        text password_hash "bcrypt"
        text role "user or admin"
        text account_status "active or disabled"
    }
    records {
        bigint id PK
        text record_name
        text category
        text sensitivity_level "public, normal, sensitive, highly_sensitive"
        jsonb record_data "contents, protected by RLS"
        text customer_id
        text external_id "import key"
    }
    customer_accounts {
        text customer_id PK
        bigint user_id FK
    }
    access_requests {
        bigint id PK
        bigint user_id FK
        bigint record_id FK
        text request_status
        timestamptz expires_at
        timestamptz consumed_at "single-use approvals"
        bigint decided_by
        text decision_note
    }
    webauthn_credentials {
        bigint id PK
        bigint user_id FK
        text credential_id
        bytea public_key "public key only"
        bigint counter
        text nickname
    }
    biometric_tokens {
        bigint id PK
        bigint user_id FK
        bigint record_id FK
        bigint credential_id FK
        text token_hash "SHA-256, not readable by the app role"
        timestamptz expires_at
        timestamptz used_at
    }
    access_logs {
        bigint id PK
        bigint user_id
        bigint target_user_id
        bigint record_id
        text action
        text verification_status "not_required, verified, failed, expired"
        text access_decision "granted or denied"
        jsonb details "never record contents"
    }
```

Other objects:
- `record_catalog`: a metadata-only view of `records`.
- `schema_migrations`: tracks the applied migration files.
- `record_permissions`: a table from the original schema that the current API does not use.

### Database roles

| Role | Login | Purpose |
| --- | :---: | --- |
| Owner/admin (e.g. `postgres`) | ✓ | Runs migrations, the CSV import, the tests and the password reset script. **Never used by the API.** |
| `biolock_app` | ✓ | The API's runtime role: not a superuser, no `BYPASSRLS`, no `CREATEDB` or `CREATEROLE`. It can read only the columns and functions it is granted (for example, it cannot read `biometric_tokens.token_hash`). |
| `biolock_catalog_owner` | ✗ | A no-login role that owns `record_catalog`. It is granted only metadata columns, so the view can never expose record contents. |

### Functions and triggers

| Object | Kind | Responsibility |
| --- | --- | --- |
| `app_user_id()`, `app_role()` | Function | Read the transaction-local security context set by the API |
| `app_has_valid_approval()` | Function | Is there an approved, unexpired (and for highly sensitive, unused) request? |
| `app_has_fresh_authorization()` | `SECURITY DEFINER` | Was a valid authorization for this record consumed in the current transaction? |
| `issue_record_authorization()` | `SECURITY DEFINER` | Re-checks everything, then stores a hashed, bound, short-lived authorization |
| `consume_record_authorization()` | `SECURITY DEFINER` | Uses an authorization exactly once; for highly sensitive records it also uses up the approval |
| `record_authorization_status()` | `SECURITY DEFINER` | Classifies why the caller's own authorization was refused, for the audit log |
| `admin_update_record_metadata()` | `SECURITY DEFINER` | Lets an administrator edit metadata; lowering a protected classification requires a fresh authorization |
| `register_app_user()`, `lookup_app_user()` | `SECURITY DEFINER` | Registration and sign-in lookup without broad table access |
| `audit_event()` | `SECURITY DEFINER` | Writes an audit row from triggers; records `verified` when an authorization was consumed |
| `users_guard` | Trigger | Blocks self-promotion, changes to one's own role or status, and removing the last active administrator |
| `access_requests_guard` | Trigger | Forces new requests to `pending`. Only administrators decide, and never on their own requests. Decided requests cannot be edited or decided again. Caps highly sensitive approvals at 24 h. |
| `biometric_tokens_guard` | Trigger | Makes authorizations immutable and single-use |
| `records_classification_guard` | Trigger | Only administrators may change a record's classification |
| `*_audit` triggers | Trigger | Audit changes to users, records, requests, customer assignments and authenticators |
| `access_logs_append_only`, `access_logs_no_truncate` | Trigger | Reject `UPDATE`, `DELETE` and `TRUNCATE` on the audit log |

Every `SECURITY DEFINER` function sets a fixed `search_path` and has `EXECUTE` revoked from `PUBLIC`.

---

## 11. Security implementation

### Defence in depth

| Layer | Controls |
| --- | --- |
| **HTTP / API** | CORS limited to `FRONTEND_ORIGIN`. `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`. JSON bodies capped at 32 KB. `x-powered-by` disabled. Internal error details hidden when `NODE_ENV=production`. |
| **Sessions** | JWT HS256 with issuer `biolockdb` and an algorithm allow-list. The API refuses to start with a `JWT_SECRET` under 32 characters or the example placeholder. The user is reloaded on every request, so disabling an account ends access immediately. |
| **Passwords** | bcrypt cost 12. At least 10 characters with upper- and lowercase letters and a digit, and not containing the username. Sign-in uses a constant-time dummy hash for unknown accounts. |
| **Rate limits** | Sign-in: 30 per IP and 8 per account per 15 min. Registration: 10 per IP per hour. Password confirmation: 5 per 15 min. Device verification: 20 per 5 min. |
| **WebAuthn** | User verification required. Attestation `none`. `excludeCredentials` prevents registering the same authenticator twice. Assertions are limited to the user's own credentials. Signature counters are tracked. Adding or removing an authenticator requires the current password. Challenges are single-use and expire after 120 s (authentication) or 180 s (registration). |
| **Database** | FORCE RLS on all 8 application tables. Restricted `biolock_app` role, with a startup check that refuses roles with superuser or `BYPASSRLS`. Transaction-local security context. Column-level grants. Guard triggers. Hardened `SECURITY DEFINER` functions. |
| **Step-up authorizations** | 256-bit random values with only SHA-256 hashes stored. Bound to one user, one record and one authenticator. Single use, 60 s lifetime. Removed when their authenticator is removed. |
| **Audit** | Append-only audit log (triggers block `UPDATE`, `DELETE` and `TRUNCATE`). Denials are logged in a separate transaction so they survive the rollback of the refused action. Entries contain identifiers and decisions, never record contents. |

### Audited events

These include sign-in, sign-out and failed sign-in, account creation, record reads and protected reads, record creation, edits, deletion and classification changes, access request submission, approval, rejection, revocation and cancellation, device verification, authenticator registration, removal and failed setup, failed password confirmation, role and status changes, profile updates, customer assignment changes, and operator password resets.

### Privacy by design

- **No biometric data.** Only WebAuthn public keys, counters and authenticator metadata are stored.
- **Metadata separated from contents.** List and search endpoints read a view that has no contents column.
- **Logs without contents.** The audit log never stores record contents.
- **Security monitoring** shows counts and lists derived from recorded events, using fixed and documented thresholds. There are no invented risk scores.

---

## 12. Screenshots and application preview

> [!NOTE]
> Screenshots have not been added to the repository yet. The table below lists the recommended views. Use a demo account when capturing them, so no real names or emails appear.

| # | View | Theme | What it should show |
| --- | --- | --- | --- |
| 1 | Sign in | Light and dark | Brand panel, sign-in form, theme toggle |
| 2 | User overview | Light | Records in scope, ready-to-open approvals, recent activity |
| 3 | Record explorer | Light | Metadata list with classification and access-state badges |
| 4 | Record detail, before verification | Dark | Access state and the **Verify and open** action |
| 5 | Device verification prompt | Either | The browser's or operating system's WebAuthn dialog |
| 6 | Record detail, after verification | Dark | Protected contents shown after verification |
| 7 | Security settings | Light | Registered authenticators |
| 8 | Admin overview | Dark | Totals, 14-day access-decision chart, classification breakdown |
| 9 | Admin access requests | Light | Request review with an approval duration |
| 10 | Audit log | Dark | Filters and audited events with verification status |
| 11 | Security monitoring | Light | Failed sign-ins, repeated denials, authorization usage |
| 12 | Mobile | Light | Navigation drawer and record cards |

<!-- To add screenshots: save PNG files under docs/screenshots/ and embed them here, for example
![Admin overview](docs/screenshots/admin-overview.png) -->

---

## 13. Project folder structure

```text
BioLockDB/
├── backend/                         Express API
│   ├── database/                    SQL migrations (applied by scripts/setup-db.js)
│   │   ├── 001_schema.sql           Tables, roles, RLS, core functions
│   │   ├── 002_seed.sql             Four demo records
│   │   ├── 003_fix_auth_function_types.sql   (superseded by 001; not applied)
│   │   ├── 004_dashboard_policies.sql
│   │   ├── 005_banking_customer_access.sql
│   │   ├── 006_require_approved_transaction_request.sql
│   │   ├── 007_security_hardening.sql        Tiered access, bound tokens, audit triggers
│   │   ├── 008_audit_verification.sql       Verified status for trigger-written audit rows
│   │   └── 009_authorization_status.sql     Classification of refused authorizations
│   ├── scripts/
│   │   ├── setup-db.js              Applies migrations, tracked in schema_migrations
│   │   ├── import-banking-csv.js    Optional dataset import
│   │   └── reset-password.js        Operator password reset (hidden prompt, audited)
│   ├── src/
│   │   ├── server.js                App, security headers, health, error handling
│   │   ├── config.js                Environment validation
│   │   ├── db.js                    Pool, per-request transaction context, role check
│   │   ├── middleware.js            JWT authentication, admin guard
│   │   ├── lib/                     audit, challenges, errors, rate limits, validation, access rules
│   │   └── routes/                  auth, dashboard, records, access, webauthn, users, admin
│   ├── tests/
│   │   ├── db-security.test.js      Database security suite (always rolled back)
│   │   └── authorization-audit.test.js   API test for authorizations and audit status
│   ├── .env.example
│   └── package.json
├── BioLockDB-Frontend/              React application
│   ├── public/                      favicon, theme-init.js (applies the theme before first paint)
│   ├── src/
│   │   ├── App.jsx                  Routes and role guards
│   │   ├── Pages/                   User and admin pages
│   │   ├── Components/              Shell, sidebar, charts, modal, forms, UI kit, theme toggle
│   │   ├── context/                 Auth and toast providers
│   │   ├── hooks/                   Async data, device verification, theme
│   │   ├── lib/                     Formatting, labels, password rules, WebAuthn helpers
│   │   ├── services/api.js          API client
│   │   ├── assets/                  Logos (light and dark variants)
│   │   ├── index.css                Design tokens (light and dark themes)
│   │   └── App.css                  Component styles
│   ├── .env.example
│   └── package.json
├── indian_banking_transactions.csv  Reference dataset (see below)
└── README.md
```

---

## 14. Installation and setup

The commands below are for **Windows PowerShell**. Paths use `\`; on macOS or Linux, use `/` and `cp` instead of `Copy-Item`.

### Prerequisites

| Requirement | Notes |
| --- | --- |
| **Node.js** 20.19+ or 22.12+ (with npm) | Required by Vite 8. Developed on Node.js 24.11. |
| **PostgreSQL 18** | Developed and tested on 18.6. Includes `psql` and pgAdmin. |
| **Git** | To clone the repository |
| A WebAuthn-capable browser and authenticator | For example Chrome or Edge with Windows Hello, a passkey or a security key. Only Chrome has been tested (see [Testing](#18-testing-and-verification)). |

### Step 1: clone the repository

```powershell
git clone https://github.com/itsNishaad/BioLockDB.git
cd BioLockDB
```

### Step 2: create the database

Open `psql` as the PostgreSQL superuser (or use pgAdmin):

```powershell
psql -U postgres
```

Then, at the `postgres=#` prompt:

```sql
CREATE DATABASE "BioLockDB";
\q
```

### Step 3: install dependencies

```powershell
cd backend
npm install
cd ..\BioLockDB-Frontend
npm install
cd ..
```

### Step 4: create the environment files

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item BioLockDB-Frontend\.env.example BioLockDB-Frontend\.env
```

Generate a JWT secret and paste it into `JWT_SECRET` in `backend\.env`:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

In `backend\.env`, set `DATABASE_ADMIN_URL` to the owner connection, for example `postgresql://postgres:<your-postgres-password>@localhost:5432/BioLockDB`. All variables are described in [Environment variables](#15-environment-variables).

> [!IMPORTANT]
> Never commit `.env` files. They are listed in `.gitignore`; only the `.env.example` templates belong in Git. If a password contains special characters, URL-encode them in connection URLs.

### Step 5: create the schema

```powershell
cd backend
npm run db:setup
```

This creates the tables, roles, policies, functions, triggers and four demo records. See [Database setup and migrations](#16-database-setup-and-migrations).

### Step 6: set the application role's password

The schema creates the `biolock_app` login role **without** a password. Set one:

```powershell
psql -U postgres -d BioLockDB
```

```sql
\password biolock_app
\q
```

Then put the same password into `DATABASE_URL` in `backend\.env`:
`postgresql://biolock_app:<biolock-app-password>@localhost:5432/BioLockDB`.

### Step 7: create the first administrator

1. Start the application ([Running the application](#17-running-the-application)) and register an account at <http://localhost:5173/register>. Public registration always creates a standard user.
2. Promote that account once, using the owner connection:

```powershell
psql -U postgres -d BioLockDB
```

```sql
UPDATE users SET role = 'admin' WHERE lower(username) = lower('<your-username>');
\q
```

3. Sign out and sign in again. Further administrators can be created from **Admin → Users**. The promotion is recorded in the audit log.

### Step 8: give a user access to records

Standard users see only records of customer accounts assigned to them. As an administrator, open **Customer assignments** and assign a customer ID to the user, for example `DEMO-CUST-001` from the demo records or a `CUST…` ID from the imported dataset. Each user then registers an authenticator under **Security settings** before opening protected records.

---

## 15. Environment variables

### Backend (`backend/.env`)

| Variable | Required | Default | Description |
| --- | :---: | --- | --- |
| `DATABASE_URL` | ✓ | – | Runtime connection as the restricted **`biolock_app`** role. The API refuses to start if this role is a superuser or has `BYPASSRLS`. |
| `DATABASE_ADMIN_URL` | For setup, import, tests and password reset | – | Owner connection used by `db:setup`, `db:import-banking`, `test:db`, `test:api` and `user:reset-password`. Never used by the API. |
| `JWT_SECRET` | ✓ | – | A unique random secret of at least 32 characters. The example placeholder is rejected. |
| `JWT_EXPIRES_IN` | | `2h` | Session lifetime |
| `PORT` | | `4000` | API port |
| `NODE_ENV` | | – | `production` hides internal error details in responses |
| `FRONTEND_ORIGIN` | | `http://localhost:5173` | Allowed CORS origin |
| `WEBAUTHN_RP_NAME` | | `BioLockDB` | Relying-party name shown by authenticators |
| `WEBAUTHN_RP_ID` | | `localhost` | Relying-party ID (the site's host name). Passkeys are bound to it, so changing it invalidates registered authenticators. |
| `WEBAUTHN_ORIGIN` | | `http://localhost:5173` | The exact origin the browser shows |
| `PGSSL` | | – | Set to `true` to connect with TLS and certificate verification |
| `TEST_API_PORT` | | `4101` | Port used by `npm run test:api` |

### Frontend (`BioLockDB-Frontend/.env`)

| Variable | Default | Description |
| --- | --- | --- |
| `VITE_API_URL` | `http://localhost:4000/api` | Base URL of the API |

---

## 16. Database setup and migrations

`npm run db:setup` (from `backend`) applies the SQL files in `backend/database` in this order, using `DATABASE_ADMIN_URL`:

`001` → `004` → `005` → `006` → `002` (seed) → `007` → `008` → `009`

- Each applied file is recorded in `schema_migrations`, so re-running the command is safe and applies only new files.
- On a database created before migration tracking existed, files `001`–`006` are marked as already applied.
- `003_fix_auth_function_types.sql` is superseded by `001` and is not applied.

> [!WARNING]
> **Back up before migrating a database that holds data**, for example:
> `pg_dump -U postgres -Fc -f biolockdb-backup.dump BioLockDB`
> Keep backups outside the repository; dump files are ignored by Git. Never run setup SQL as `biolock_app`.

**Dry-running a migration.** The test suite can apply a migration inside its own rolled-back transaction and test the result without changing the database:

```powershell
npm run test:db -- --apply-migration database/009_authorization_status.sql
```

### Optional: the banking dataset

The repository root contains `indian_banking_transactions.csv`: about 80 MB and 550,000 transactions for 79,916 pseudonymous customer IDs between 2019 and 2024. It contains no names, contact details or account numbers. Import it with:

```powershell
npm run db:import-banking -- "..\indian_banking_transactions.csv"
```

The importer streams the file in batches through `DATABASE_ADMIN_URL`. Re-running it updates rows by transaction ID. Rows are classified as `sensitive`, and rows flagged as fraud as `highly_sensitive`.

---

## 17. Running the application

Open two PowerShell windows from the repository root.

**Backend** (automatically restarts on file changes):

```powershell
cd backend
npm run dev
```

**Frontend:**

```powershell
cd BioLockDB-Frontend
npm run dev
```

| URL | What |
| --- | --- |
| <http://localhost:5173> | The application |
| <http://localhost:4000/api> | The API |
| <http://localhost:4000/api/health> | Health check. A healthy response is `{"status":"ok","service":"BioLockDB API","database":"connected"}`; it returns `503` when the database is unreachable. |

**Other scripts**

| Where | Command | Purpose |
| --- | --- | --- |
| `backend` | `npm start` | Start the API without file watching |
| `backend` | `npm run user:reset-password -- <username or email>` | Operator password reset. The password is entered at a hidden prompt (never on the command line), the sign-up rules apply, the current password is refused, and the reset is audited. Existing sessions remain valid until they expire; disable and re-enable the account to end them at once. |
| `BioLockDB-Frontend` | `npm run build` | Production build into `dist/` |
| `BioLockDB-Frontend` | `npm run preview` | Serve the production build locally. Its origin differs from the dev server, so update `FRONTEND_ORIGIN` and `WEBAUTHN_ORIGIN` to match. |
| `BioLockDB-Frontend` | `npm run lint` | ESLint |

---

## 18. Testing and verification

### Automated tests in this repository

| Command (from `backend`) | What it covers | Last verified result |
| --- | --- | --- |
| `npm run test:db` | **Database security suite**, run as `biolock_app` inside one transaction that is always rolled back. Covers RLS isolation between users and customers; metadata scoping; tiered reads; privilege escalation (self-promotion, editing others, last-admin protection); access request rules (forced `pending`, duplicates, scope, no self-approval, no re-deciding); authorization issuing, scoping, theft, expiry, replay and tampering; refusal classification (forged, other user's, wrong record, used, expired, valid, missing); the 24-hour single-use approval for highly sensitive records; admin step-up for reads, edits and reclassification; audit immutability and visibility. Also reports query timings on the full dataset. | **67 passed, 0 failed** (3 Dec 2026) |
| `npm run test:api` | **API test of authorizations and audit status.** Starts the API on port 4101 and sends protected reads, edits and deletes with missing, malformed, forged, other user's, wrong-record, replayed, expired and valid authorizations. Checks each HTTP status, the resulting PostgreSQL change and the verification status written to the audit log; also checks that a refused read does not use up the authorization and that the audit log stays append-only and free of record contents. Creates and deletes its own temporary users and records. The audit rows it writes remain, because the log is append-only. | **28 passed, 0 failed** (3 Dec 2026) |

| Command (from `BioLockDB-Frontend`) | Result |
| --- | --- |
| `npm run lint` | No errors (4 Dec 2026) |
| `npm run build` | Succeeds (4 Dec 2026) |

### End-to-end and manual verification (scripts not included)

These checks ran during development with a headless-Chrome harness driven over the Chrome DevTools Protocol. The harness is **not part of this repository**, so treat these results as a development record rather than a reproducible test:

- **Full user and admin workflow, 120 of 120 checks passed (3 Dec 2026).** Covered:
  - Registration and validation, and authenticator registration with password confirmation.
  - Request, approve, reject, revoke and cancel, and single-use highly sensitive reads.
  - Admin record create, edit, verified content edit, reclassify and delete.
  - User create, edit, role change, disable and enable, and authenticator reset.
  - Customer assignment and unassignment.
  - RLS checked directly in PostgreSQL, and audit entries checked for every action.
  - No browser console errors.
- **The device was emulated.** WebAuthn ran against Chrome's **virtual authenticator** (CTAP2 with user verification), so the browser's real WebAuthn API and the server's real verification code were exercised.
- **Attack cases were refused with `403`:** reusing an authorization, using one on a different record, a forged one, a missing one, an expired one, and an assertion signed by **another account's authenticator**.
- **Theme switching: 7 of 7 behaviour checks passed (4 Dec 2026).** Covered the system default, live following of the device setting, the toggle, persistence across reloads, and a fallback for an invalid stored value.

### Not yet tested

- A physical fingerprint or face prompt on real hardware (only the virtual authenticator was used)
- Browsers other than Chrome
- The cross-device (QR code / phone) WebAuthn flow
- Deployment over HTTPS, behind a proxy, or with more than one API instance
- Load and performance testing beyond the timings in `test:db`

---

## 19. Security considerations and limitations

BioLockDB demonstrates a layered design. It **does not claim complete security** and is **not production-ready**.

- **Trust boundary.** PostgreSQL enforces policy *given* the context the API sets. Anyone able to run arbitrary SQL as `biolock_app` could set that context, so its password must be protected like any other secret. A database superuser can still alter triggers and policies, including the audit log's append-only protection.
- **Single instance.** WebAuthn challenges and rate-limit counters live in process memory, so the API must run as one instance.
- **Local HTTP only.** WebAuthn works on `localhost` over HTTP for development. Any other deployment needs HTTPS and matching `WEBAUTHN_RP_ID` and `WEBAUTHN_ORIGIN` values.
- **Session token storage.** The JWT is stored in `localStorage`, which is readable by script if a cross-site scripting flaw were introduced. JWTs cannot be revoked individually; disabling the account ends access immediately because the user is reloaded on every request.
- **Password management.** There is no self-service password change or email-based reset. Operators use `npm run user:reset-password`. Sign-in uses a password only; WebAuthn is required for protected actions, not for sign-in.
- **Catalog view performance trade-off.** `record_catalog` deliberately disables `security_barrier`, so the planner can use indexes over 550,000 rows. The rationale is documented in `007_security_hardening.sql`: in this trust model, the barrier protects only against callers who could already set the security context themselves.
- **Dataset.** The banking CSV contains no direct identifiers but includes financial attributes. Its original source and licence are not documented in this repository.
- **Operational gaps.** A production deployment would also need managed secrets, monitoring and alerting, tested backups, CI running the test suites, and an independent security review.

---

## 20. Future scope

- A clinical-records module and dataset to match the hospital scenario in the problem statement
- Self-service password change and a secure password-reset flow
- Passkey sign-in, in addition to passkey step-up
- Sessions in `httpOnly` cookies with server-side revocation
- Shared challenge and rate-limit storage (for example Redis) for multi-instance deployment
- HTTPS deployment guide and container setup
- The end-to-end browser harness committed to the repository, with tests run in CI
- Audit export to an external log or SIEM system for tamper evidence beyond the database
- Testing on physical biometric devices, other browsers and the cross-device QR flow

---

## 21. Contributors

| Contributor | Role |
| --- | --- |
| [@itsNishaad](https://github.com/itsNishaad) | Repository owner |
| _To be added_ | _Team members, guide or supervisor, institution_ |

---

## 22. License

No license has been chosen for this project yet. Until a `LICENSE` file is added, all rights are reserved by the author(s).
