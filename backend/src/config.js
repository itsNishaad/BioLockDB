import "dotenv/config";

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} in backend/.env (see backend/.env.example).`);
  return value;
}

function jwtSecret() {
  const secret = required("JWT_SECRET");
  if (secret.length < 32 || /replace-with|changeme|secret/i.test(secret))
    throw new Error(
      "JWT_SECRET must be a unique random value of at least 32 characters, not the example placeholder.",
    );
  return secret;
}

export const config = Object.freeze({
  port: Number(process.env.PORT || 4000),
  production: process.env.NODE_ENV === "production",
  databaseUrl: required("DATABASE_URL"),
  jwtSecret: jwtSecret(),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "2h",
  frontendOrigin: process.env.FRONTEND_ORIGIN || "http://localhost:5173",
  webauthn: Object.freeze({
    rpName: process.env.WEBAUTHN_RP_NAME || "BioLockDB",
    rpID: process.env.WEBAUTHN_RP_ID || "localhost",
    origin: process.env.WEBAUTHN_ORIGIN || "http://localhost:5173",
  }),
  // Lifetime of the single-use authorization issued after a verified WebAuthn assertion.
  authorizationTtlSeconds: 60,
});
