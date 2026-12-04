import { Link } from "react-router-dom";
import { Compass } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { Card, EmptyState } from "../Components/ui";

export default function NotFound() {
  const { user } = useAuth();
  return (
    <Card>
      <EmptyState
        icon={Compass}
        title="Page not found"
        action={
          <Link className="btn btn-primary btn-sm" to={user?.role === "admin" ? "/admin" : "/dashboard"}>
            Go to overview
          </Link>
        }
      >
        The address may be mistyped, or the page may have moved.
      </EmptyState>
    </Card>
  );
}
