import { useCallback, useRef, useState } from "react";
import { verifyForRecord } from "../lib/webauthn";

/**
 * Runs WebAuthn step-up for one record, then immediately passes the single-use
 * authorization to `action` (read, update or delete). The authorization is never stored:
 * it lives only for the duration of this call.
 *
 * stage: idle → challenge → device → verifying → using → done | error
 */
export function useDeviceVerification(recordId) {
  const [stage, setStage] = useState("idle");
  const [error, setError] = useState(null);
  const running = useRef(false);

  const run = useCallback(
    async (action) => {
      if (running.current) return null;
      running.current = true;
      setError(null);
      try {
        const { authorization } = await verifyForRecord(recordId, { onStage: setStage });
        setStage("using");
        const result = await action(authorization);
        setStage("done");
        return result;
      } catch (caught) {
        setError(caught);
        setStage("error");
        return null;
      } finally {
        running.current = false;
      }
    },
    [recordId],
  );

  const reset = useCallback(() => {
    setStage("idle");
    setError(null);
  }, []);

  const busy = ["challenge", "device", "verifying", "using"].includes(stage);
  return { stage, error, busy, run, reset };
}

export const STAGE_LABEL = {
  challenge: "Preparing a one-time challenge…",
  device: "Complete the prompt on your registered device…",
  verifying: "Checking the device signature…",
  using: "Opening with your single-use authorization…",
};
