import { isValidPin, normalizeNickname } from "@/lib/game";
import { ApiError, asRecord, dbError, readJson, withApi } from "@/server/api";
import { getPlayer, getSessionByPin } from "@/server/queries";
import { supabaseAdmin } from "@/server/supabase";
import { parseUuid } from "@/server/validate";

export async function POST(request: Request) {
  return withApi(async () => {
    const body = asRecord(await readJson(request));

    const pin = body.pin;
    if (!isValidPin(pin)) {
      throw new ApiError("PIN hry musí mít šest číslic.", 400);
    }

    const nickname = normalizeNickname(body.nickname);
    if (!nickname) {
      throw new ApiError("Zadej prosím přezdívku (1 až 24 znaků).", 400);
    }

    // Chosen by the phone, so that repeating a request whose reply got lost
    // finds the same player instead of reporting the nickname as taken.
    const playerId =
      body.playerId === undefined
        ? undefined
        : parseUuid(body.playerId, "Identifikátor hráče");

    const session = await getSessionByPin(pin);

    if (session.status === "finished") {
      throw new ApiError("Tato hra už skončila.", 409);
    }

    const joined = (player: { id: string; nickname: string }) => ({
      playerId: player.id,
      nickname: player.nickname,
      sessionId: session.id,
      pin: session.pin,
      status: session.status,
    });

    const { data, error } = await supabaseAdmin()
      .from("players")
      .insert({
        ...(playerId ? { id: playerId } : {}),
        session_id: session.id,
        nickname,
      })
      .select("id, nickname, score")
      .single();

    if (error) {
      if (error.code === "23505") {
        const mine = playerId ? await getPlayer(session.id, playerId) : null;
        if (mine?.nickname === nickname) return joined(mine);

        throw new ApiError(
          "Tuhle přezdívku už někdo používá. Vyber si prosím jinou.",
          409,
        );
      }
      throw dbError(error);
    }

    return joined(data);
  });
}
