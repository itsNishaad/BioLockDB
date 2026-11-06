# BioLockDB

BioLockDB is a demonstration of step-up WebAuthn authentication with PostgreSQL row-level security (RLS). The browser talks to the Express REST API; the API talks to PostgreSQL using the restricted `biolock_app` role.

## Requirements

- Node.js 20.19+ (Vite 8 requirement)
- PostgreSQL 18 (the scripts use standard PostgreSQL features and `pgcrypto`/`citext`)
- A local development origin such as `http://localhost:5173` for WebAuthn

## Database setup

Create the database, then install dependencies and apply the schema with a database owner connection. Example using `psql` as the local PostgreSQL administrator:

```sql
CREATE DATABASE "BioLockDB";
```

In `backend`, copy `.env.example` to `.env`, set `DATABASE_ADMIN_URL` to the schema-owner connection, and set `DATABASE_URL` to the restricted `biolock_app` connection. Apply schema and demo records:

```powershell
cd backend
npm install
npm run db:setup
```

The schema creates `biolock_app` as `NOSUPERUSER NOBYPASSRLS`. Set its password using a secure PostgreSQL administration session, for example `\password biolock_app` in `psql`; do not place credentials in source control. The role must not own the tables. The setup script intentionally requires `DATABASE_ADMIN_URL` so an application connection cannot silently run migrations.

## Run locally

Terminal 1:

```powershell
cd backend
npm run dev
```

Terminal 2:

```powershell
cd BioLockDB-Frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Configure `VITE_API_URL` only when the API is not at `http://localhost:4000/api`. Use `/api/health` to check the API and database connection. Register a regular account from the UI. Do not register an administrator through the public form; create or promote one through an owner-controlled database administration action.

## Security notes

- Public registration always assigns the `user` role. Admin endpoints check a signed server-side JWT role and database policies also require the transaction-local app context.
- Passwords use bcrypt. JWT and database secrets are environment-only.
- WebAuthn challenges are short-lived, user-scoped, kept in process memory and require user verification. For multi-instance deployment, replace the in-memory challenge store with shared storage. Browser authentication can be a platform passkey, security key, PIN, or another local verification method. No biometric templates are stored.
- Sensitive access creates a random bearer authorization value; PostgreSQL stores its SHA-256 hash and scopes it to one user and record. The protected read consumes it in the same transaction as the RLS-guarded query. The raw value is accepted only by the backend and is never treated as proof until WebAuthn verification succeeds.
- PostgreSQL RLS is enabled and forced on the protected tables. The app role is explicitly non-owner, non-superuser and `NOBYPASSRLS`. `app_has_fresh_authorization` uses a fixed `search_path` and returns only a boolean. The metadata-only `record_catalog` view is owned by a separate `NOLOGIN BYPASSRLS` role that can read only catalog columns; the API role cannot assume that role. The records trigger protects classification updates; it does not protect reads. SELECT restrictions are policies.
- The application pool must be network-private and its credentials must never be exposed to browsers. PostgreSQL custom settings are transaction-local and only set in backend transactions. This is a learning/demo implementation and needs independent security review before production use.

## Implemented API surface

Authentication: `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`. Records: `GET /api/records`, `GET /api/records/:id`, admin create/update/delete. Access: `POST /api/access/request`, history and request listing, plus `POST /api/records/:id/access` for a verified one-time authorization. WebAuthn registration and authentication option/verification endpoints are included. Admin APIs include users, audit logs and statistics.

The user dashboard supports record browsing, sensitive access requests, access history, profile updates and authenticator management. The administrator dashboard supports user and record management, access-request decisions, audit monitoring and security statistics. These workflows use the backend API and PostgreSQL policies.

For an existing database, apply `backend/database/003_fix_auth_function_types.sql` and `backend/database/004_dashboard_policies.sql` as the PostgreSQL schema owner, then restart the backend. New databases receive the current schema through `npm run db:setup`.

### Import the banking transactions

Copy the Kaggle CSV into the repository root as `indian_banking_transactions.csv`, apply `backend/database/005_banking_customer_access.sql` as the PostgreSQL schema owner, then import from `backend`:

```powershell
npm run db:import-banking -- "..\indian_banking_transactions.csv"
```

The importer streams rows in batches and can be rerun safely by transaction ID. It marks transactions as sensitive and fraud-labeled rows as highly sensitive. After import, an administrator can use **Customer access** to search for a customer ID and assign it to a BioLockDB user. Users then see only transactions for their assigned customer IDs; opening those transactions requires fresh WebAuthn verification.

## Phase status

1. **Frontend foundation:** routed sign-in and registration, user/admin shells, responsive dashboard, record explorer, security settings and shared UI components.
2. **Backend/auth/database:** Express API, bcrypt/JWT auth, PostgreSQL pool, schema, indexes, constraints and seed data.
3. **Records/access:** role-checked record management endpoints, access requests and user history; the explorer reads server data.
4. **WebAuthn:** SimpleWebAuthn registration/authentication challenge endpoints, server verification and hash-only single-use authorization tokens.
5. **RLS/audit:** forced RLS policies, authorization helper, classification trigger and audit schema/access logging.
6. **Integration:** frontend calls the API; local setup is documented. Database-backed RLS/WebAuthn end-to-end checks require a running PostgreSQL instance and registered authenticator.

## Current verification limits

The frontend build and lint can be run with `npm run build` and `npm run lint`. Database connectivity, restricted-role RLS behavior, real authenticator ceremonies and admin flows require local PostgreSQL configuration and were not run as part of this setup.
