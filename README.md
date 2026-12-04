# BioLockDB

BioLockDB is a local demonstration of biometric step-up authentication and PostgreSQL row-level security (RLS). Users can browse transaction metadata, request access, and open approved records after fresh WebAuthn verification. Administrators manage users, records, customer assignments, requests, and audit activity.

## Stack

- React 19, Vite, and `@simplewebauthn/browser`
- Node.js, Express, JWT, bcrypt, and `@simplewebauthn/server`
- PostgreSQL with row-level security

## Requirements

- Node.js 20.19 or newer
- PostgreSQL 18 (or a compatible supported PostgreSQL version)
- A browser that supports WebAuthn/passkeys for authenticator workflows

This guide describes running the services directly on your computer; Docker is not required.

## 1. Create the database

Create a PostgreSQL database named `BioLockDB` using pgAdmin or `psql`:

```sql
CREATE DATABASE "BioLockDB";
```

The database setup script uses an owner/admin connection to create the schema, roles, policies, and demo seed records. The API itself must connect as the restricted `biolock_app` role. Do not run the API as PostgreSQL's `postgres` superuser.

## 2. Configure the backend

Copy the template and edit `backend/.env` with your local PostgreSQL credentials and a new random JWT secret. Keep the real `.env` file private; it is ignored by Git.

```powershell
Copy-Item backend/.env.example backend/.env
```

Set `DATABASE_ADMIN_URL` to a PostgreSQL schema-owner/admin connection for setup and CSV import. Set `DATABASE_URL` to the `biolock_app` role connection used by the API. URL-encode special characters in database passwords when they appear in a connection URL. Set `JWT_SECRET` to a unique random value of at least 32 characters.

The schema creates `biolock_app` with restricted privileges, but does not assign its password. Set that password through pgAdmin or a secure `psql` session (for example, `\password biolock_app`) and use the same password in `DATABASE_URL`. Never commit actual credentials.

## 3. Install dependencies and initialize PostgreSQL

From the repository root, run:

```powershell
cd backend
npm install
npm run db:setup
```

The setup script applies the SQL files in `backend/database` in order (`001`, `004`, `005`, `006`, `002` seed, `007_security_hardening.sql`, `008_audit_verification.sql`, `009_authorization_status.sql`) using `DATABASE_ADMIN_URL`, and records each applied file in a `schema_migrations` table. Re-running it is safe: files already recorded are skipped. On a database created before migration tracking existed, files `001`–`006` are recorded as already applied and only newer migrations run.

**Back up first.** Before applying a migration to a database that holds real data, take a backup (for example `pg_dump -Fc -f biolockdb-backup.dump BioLockDB`). Never apply setup SQL with the restricted API role.

The API checks its own database role at startup and refuses to run if that role is a superuser or has `BYPASSRLS`.

## 4. Start the application

Open two terminals from the repository root.

Backend terminal:

```powershell
cd backend
npm run dev
```

Frontend terminal:

```powershell
cd BioLockDB-Frontend
npm install
npm run dev
```

Open <http://localhost:5173>. The frontend calls <http://localhost:4000/api> by default; set `VITE_API_URL` in `BioLockDB-Frontend/.env` (see `.env.example`) to change it. Check backend and database connectivity at <http://localhost:4000/api/health>; a healthy response reports `"status":"ok"` and `"database":"connected"`.

## Optional: import the banking CSV

Obtain the banking CSV separately and place it at the repository root as `indian_banking_transactions.csv`. This local dataset file is excluded from Git. From `backend`, run:

```powershell
npm run db:import-banking -- "..\indian_banking_transactions.csv"
```

The importer streams the CSV in batches and uses `DATABASE_ADMIN_URL`. Re-running it updates rows by transaction ID. Imported records are classified as sensitive; rows marked as fraud are classified as highly sensitive. An administrator assigns customer IDs to users under **Customer assignments**; the owner then requests access and verifies on their device to open a transaction.

## Roles and main workflows

- **User:** register and sign in; browse metadata for records of the customer accounts assigned to them; request access to sensitive records; track and cancel requests; review their own access history; manage profile and authenticators; open records after the required approval and device verification.
- **Administrator:** dashboards and security monitoring; manage users, roles, account status and authenticator resets; assign customer accounts to users; create, edit, reclassify and delete records; approve (with an expiry), reject or revoke requests; search the audit log.

Public registration creates standard user accounts. An existing administrator can create further administrators from **Users**; PostgreSQL prevents administrators from changing their own role or status and always keeps at least one active administrator.

## Record classifications

| Classification | Assigned owner (standard user) | Administrator |
| --- | --- | --- |
| Public | Readable by any signed-in user | Readable |
| Normal | Readable directly; every read is audited | Readable; audited |
| Sensitive | Approved request **and** fresh device verification for every read | Fresh device verification for every read |
| Highly sensitive | As sensitive, but the approval is single-use and expires within 24 hours | Fresh device verification for every read |

Lists, search and metadata endpoints never return record contents. Creating, editing the contents of, deleting or lowering the classification of a protected record also requires the administrator's fresh device verification.

## Security model

- **Database-enforced access.** The API connects as the restricted `biolock_app` role (no superuser, no `BYPASSRLS`). Each request runs in a transaction whose user ID and role are set as transaction-local settings from the server-verified session; the role in the JWT is never trusted, and the user is re-loaded from the database on every request so disabling an account or changing a role takes effect immediately. Row-level security policies on records, requests, authenticators, tokens and audit logs decide what each request can see or change.
- **Step-up verification.** After a successful WebAuthn assertion (user verification required, credentials restricted to the signed-in user's own registered authenticators), the server issues a random authorization valid for about 60 seconds, for one record, one use, and bound to the authenticator that produced it. Only its SHA-256 hash is stored. The record read consumes it in the same transaction in which the RLS policy checks it.
- **Biometrics stay on the device.** WebAuthn lets the user's device (passkey, Windows Hello, Touch ID, phone or security key) confirm the user locally. BioLockDB stores only public keys and signature counters; it never receives fingerprints, face data or templates. A phone used through the browser's cross-device (QR) option is accepted only if it holds a passkey registered to the same account.
- **Authenticator changes** require the current password and are audited. Administrators can reset another user's authenticators (for a lost device), which also revokes unused authorizations.
- **Audit log.** Granted and denied reads, sign-ins (including failures), request decisions, role/status/classification changes, customer assignments and authenticator changes are recorded. The log is append-only: triggers block `UPDATE`, `DELETE` and `TRUNCATE`. Entries never contain record contents. Each refused step-up records why: `expired` for an authorization that timed out, `failed` for a missing, forged, replayed or wrong-record one, and `verified` when the device check passed but the record policy still refused.
- **Sign-in protection.** Passwords are hashed with bcrypt (cost 12) and must have 10+ characters with upper- and lowercase letters and a digit. Sign-in, registration, password confirmation and device verification are rate-limited.
- **Trust boundary.** PostgreSQL enforces policy *given* the context the API sets. Anyone able to run arbitrary SQL as `biolock_app` could set that context themselves, so the `biolock_app` password must be protected like any other application secret.

### Limits of this local setup

WebAuthn challenges and rate-limit counters live in process memory, so the API must run as a single instance. A production deployment additionally needs HTTPS, shared challenge and rate-limit storage, managed secrets, monitoring, tested backups and an independent security review.

## Tests

`npm run test:db` (from `backend`) runs the database security suite against the configured database. It creates its own fixtures inside one transaction and always rolls back, so it leaves no data behind. It checks RLS isolation between users, approval and single-use rules, token expiry and replay, admin step-up, audit immutability and the role/status guards.

`npm run test:api` (from `backend`) starts the API on port 4101 (`TEST_API_PORT`) and sends protected reads, edits and deletes with missing, malformed, forged, another user's, wrong-record, replayed, expired and valid authorizations. It checks each HTTP response, the PostgreSQL change and the verification status written to the audit log. It creates and then deletes its own users and records; the audit rows it writes stay, because the log is append-only.

## Resetting a password

There is no self-service password change yet. To rotate a password (for example one that was exposed), run from `backend`:

```powershell
npm run user:reset-password -- <username or email>
```

The script prompts for the new password without echoing it (it is never passed on the command line), applies the sign-up password rules, refuses the current password, and records a `password_reset` audit event. Sessions already signed in remain valid until their token expires (2 hours by default); disable and re-enable the account under **Users** to end them immediately.

## API overview

All endpoints are under `/api` and, except health, sign-in and registration, require `Authorization: Bearer <token>`.

| Area | Endpoints |
| --- | --- |
| Auth | `POST /auth/register`, `POST /auth/login`, `GET /auth/me`, `POST /auth/logout` |
| Dashboard | `GET /dashboard` |
| Records | `GET /records`, `GET /records/categories`, `GET /records/:id/status`, `GET /records/:id` (open tiers), `POST /records/:id/access` (protected; header `X-Biometric-Authorization`), admin `POST /records`, `PUT /records/:id`, `DELETE /records/:id` |
| Access requests | `POST /access/request`, `GET /access/requests`, `GET /access/requests/:id`, `POST /access/requests/:id/cancel`, admin `PATCH /access/requests/:id`, `GET /access/history` |
| WebAuthn | `GET /webauthn/credentials`, `POST /webauthn/register/options` (password required), `POST /webauthn/register/verify`, `PATCH`/`DELETE /webauthn/credentials/:id`, `POST /webauthn/authenticate/options`, `POST /webauthn/authenticate/verify` |
| Users | admin `GET`/`POST /users`, `GET /users/:id` (admin or self), `PATCH /users/:id/profile` (self), admin `PUT /users/:id`, `PATCH /users/:id/status`, `DELETE /users/:id/authenticators` |
| Administration | `GET /admin/overview`, `GET /admin/security`, `GET`/`PATCH /admin/customer-accounts`, `GET /admin/audit/logs`, `GET /admin/audit/actions` |

## Git hygiene

Before pushing, confirm that `backend/.env`, the root `.env`, dependency folders, build output, and the optional CSV are not staged. Commit `backend/.env.example` as the safe configuration template, never the real `.env` files or credentials. `Logins.txt` and database dumps (`*.dump`, `*.backup`, `*.bak`) are ignored; keep credentials and backups outside the repository.
