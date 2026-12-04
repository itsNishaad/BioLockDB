/** Mirrors the server's password policy (backend lib/validate.js newPassword) for live feedback. */
export function passwordChecks(password = "", username = "") {
  return [
    { label: "10 to 128 characters", met: password.length >= 10 && password.length <= 128 },
    { label: "An uppercase and a lowercase letter", met: /[a-z]/.test(password) && /[A-Z]/.test(password) },
    { label: "At least one number", met: /\d/.test(password) },
    {
      label: "Does not contain your username",
      met: password.length > 0 && (!username || !password.toLowerCase().includes(username.toLowerCase())),
    },
  ];
}

export const passwordIsValid = (password, username) => passwordChecks(password, username).every((rule) => rule.met);
