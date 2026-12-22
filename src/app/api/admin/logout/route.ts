import { withApi } from "@/server/api";
import { endUserSession } from "@/server/auth";

export async function POST() {
  return withApi(async () => {
    await endUserSession();
    return { ok: true };
  });
}
