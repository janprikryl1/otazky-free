import { ApiError, dbError, withApi } from "@/server/api";
import { requireOwnSession } from "@/server/guard";
import { getPlayer } from "@/server/queries";
import { buildAdminState } from "@/server/state";
import { supabaseAdmin } from "@/server/supabase";
import { parseUuid } from "@/server/validate";

/**
 * Removes a player, for a double join or a dead phone. Their answers go
 * with them (ON DELETE CASCADE) and a trigger fixes the player count.
 */
export async function DELETE(
  _request: Request,
  ctx: RouteContext<"/api/admin/sessions/[sessionId]/players/[playerId]">,
) {
  return withApi(async () => {
    const params = await ctx.params;
    const sessionId = parseUuid(params.sessionId, "Identifikátor hry");
    const playerId = parseUuid(params.playerId, "Identifikátor hráče");

    const session = await requireOwnSession(sessionId);

    if (session.status === "finished") {
      throw new ApiError("Hra už skončila, hráče už odebrat nelze.", 409);
    }

    const player = await getPlayer(session.id, playerId);

    if (!player) {
      throw new ApiError("Tenhle hráč v této hře není.", 404);
    }

    const { error } = await supabaseAdmin()
      .from("players")
      .delete()
      .eq("id", player.id)
      .eq("session_id", session.id);

    if (error) throw dbError(error);

    return buildAdminState(session.id);
  });
}
