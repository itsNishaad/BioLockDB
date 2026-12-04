import { browserSupportsWebAuthn, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { webauthnApi } from "../services/api";

export function webauthnUnavailableReason() {
  if (!window.isSecureContext)
    return "Device verification needs a secure connection (HTTPS or localhost).";
  if (!browserSupportsWebAuthn()) return "This browser does not support passkeys or security keys.";
  return null;
}

/** Converts browser WebAuthn errors into plain-language messages. */
export function describeWebAuthnError(error) {
  switch (error?.name) {
    case "NotAllowedError":
      return "The request was cancelled or timed out on your device. Try again and complete the prompt.";
    case "InvalidStateError":
      return "This authenticator is already registered to your account.";
    case "SecurityError":
      return "Your browser blocked the request because this site's address does not match the configured relying party.";
    case "AbortError":
      return "The device prompt was closed before it finished.";
    case "NotSupportedError":
      return "No supported authenticator is available on this device.";
    default:
      return error?.message || "Device verification failed.";
  }
}

/**
 * Runs the full step-up ceremony for one record and returns the single-use authorization
 * the server issued. The authorization is valid for one request within its expiry window.
 */
export async function verifyForRecord(recordId, { onStage } = {}) {
  const unavailable = webauthnUnavailableReason();
  if (unavailable) throw Object.assign(new Error(unavailable), { code: "UNSUPPORTED" });
  onStage?.("challenge");
  const options = await webauthnApi.authenticationOptions(recordId);
  onStage?.("device");
  let response;
  try {
    response = await startAuthentication({ optionsJSON: options });
  } catch (error) {
    throw Object.assign(new Error(describeWebAuthnError(error), { cause: error }), {
      code: "DEVICE_" + (error?.name || "ERROR"),
    });
  }
  onStage?.("verifying");
  return webauthnApi.authenticationVerify(recordId, response);
}

/** Registers a new authenticator after the server has confirmed the user's password. */
export async function registerAuthenticator(password, nickname) {
  const unavailable = webauthnUnavailableReason();
  if (unavailable) throw new Error(unavailable);
  const options = await webauthnApi.registerOptions(password);
  let response;
  try {
    response = await startRegistration({ optionsJSON: options });
  } catch (error) {
    throw new Error(describeWebAuthnError(error), { cause: error });
  }
  return webauthnApi.registerVerify(response, nickname);
}
