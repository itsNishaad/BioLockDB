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

The setup script applies `001_schema.sql`, `004_dashboard_policies.sql`, `005_banking_customer_access.sql`, `006_require_approved_transaction_request.sql`, and then `002_seed.sql`, using `DATABASE_ADMIN_URL`. For a database that already has the earlier schema, apply any missing migrations as the schema owner; in particular, `006_require_approved_transaction_request.sql` enforces the approved-request gate for customer transactions. Do not apply setup SQL using the restricted API role.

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

Open <http://localhost:5173>. The API defaults to <http://localhost:4000/api>. Check backend and database connectivity at <http://localhost:4000/api/health>; a healthy response reports `"status":"ok"` and `"database":"connected"`.

## Optional: import the banking CSV

Obtain the banking CSV separately and place it at the repository root as `indian_banking_transactions.csv`. This local dataset file is excluded from Git. From `backend`, run:

```powershell
npm run db:import-banking -- "..\indian_banking_transactions.csv"
```

The importer streams the CSV in batches and uses `DATABASE_ADMIN_URL`. Re-running it updates rows by transaction ID. Imported records are classified as sensitive; rows marked as fraud are classified as highly sensitive. The data remains protected by database policies. An administrator can assign customer IDs to users; a user needs an approved access request for a transaction and fresh WebAuthn verification before its protected content is returned.

## Roles and main workflows

- **User:** register/sign in, browse transaction metadata, request access, view request decisions and own access history, manage profile and passkeys, and open authorized records after fresh device verification.
- **Administrator:** manage users and account status, assign customer IDs, create/edit/delete records and set classifications, approve or reject requests, and view audit activity and security statistics.

Public registration creates standard user accounts. Promote an administrator only through a trusted database-owner/admin process; do not expose role assignment in the public registration form.

## Security notes

- Passwords are hashed with bcrypt. The browser never receives database credentials.
- The runtime API uses the restricted `biolock_app` database role. PostgreSQL RLS and transaction-local user context enforce access at the database layer.
- Sensitive reads require an approved request, the user's customer assignment, and a fresh, user-verified WebAuthn ceremony. Authorization is scoped to a one-time record read.
- WebAuthn verifies through the user's device (such as a passkey, fingerprint, face recognition, PIN, or security key); BioLockDB does not receive or store biometric images/templates.
- WebAuthn challenges are held in process memory for this local/demo setup. A production multi-instance deployment needs shared challenge storage, HTTPS, managed secrets, operational monitoring, backups, and an independent security review.

## Git hygiene

Before pushing, confirm that `backend/.env`, the root `.env`, dependency folders, build output, and the optional CSV are not staged. Commit `backend/.env.example` as the safe configuration template, never the real `.env` files or credentials.
