import type { ReactNode } from "react";

import { currentUser } from "@/server/auth";

import { LoginForm } from "./login-form";

/**
 * Reads the session cookie, so it must always sit inside <Suspense>
 * (Cache Components treats cookies as request-time data).
 */
export async function AdminGate({ children }: { children: ReactNode }) {
  if (!(await currentUser())) {
    return <LoginForm />;
  }

  return <>{children}</>;
}
