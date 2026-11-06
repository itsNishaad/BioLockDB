import jwt from "jsonwebtoken";
import { withUserTransaction } from "./db.js";

export function authenticate(req, res, next) {
  const token = req.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ error: "Sign in is required." });

  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: "Session is invalid or expired." });
  }

  withUserTransaction(claims, (client) =>
    client.query(
      "SELECT id,full_name,username,email,role,account_status FROM users WHERE id=$1",
      [claims.id],
    ),
  )
    .then(({ rows }) => {
      const user = rows[0];
      if (!user || user.account_status !== "active")
        return res
          .status(401)
          .json({ error: "Account is inactive or unavailable." });
      req.user = user;
      next();
    })
    .catch(next);
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin")
    return res.status(403).json({ error: "Administrator access is required." });
  next();
}
