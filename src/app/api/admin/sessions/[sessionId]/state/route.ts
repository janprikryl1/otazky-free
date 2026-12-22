import { connection } from "next/server";

import { withApi } from "@/server/api";

import { requireOwnSession } from "@/server/guard";
import { buildAdminState } from "@/server/state";
import { parseUuid } from "@/server/validate";

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/admin/sessions/[sessionId]/state">,
) {
  return withApi(async () => {
    await connection();

    const sessionId = parseUuid(
      (await ctx.params).sessionId,
      "Identifikátor hry",
    );
    await requireOwnSession(sessionId);

    return buildAdminState(sessionId);
  });
}
