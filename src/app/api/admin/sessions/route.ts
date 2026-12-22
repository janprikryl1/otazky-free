import { connection } from "next/server";
import type { GameStatus } from "@/lib/types";
import { dbError, withApi } from "@/server/api";
import { requireUser } from "@/server/guard";
import { supabaseAdmin } from "@/server/supabase";

export type AdminSessionListItem = {
  id: string;
  pin: string;
  status: GameStatus;
  playerCount: number;
  createdAt: string;
  quizTitle: string;
};

/** Recent games, so the moderator can get back after closing the tab. */
export async function GET() {
  return withApi(async () => {
    await connection();
    const user = await requireUser();
    const db = supabaseAdmin();

    const { data: owned, error: quizError } = await db
      .from("quizzes")
      .select("id")
      .eq("owner_id", user.id);

    if (quizError) throw dbError(quizError);

    const quizIds = (owned ?? []).map((quiz) => quiz.id);
    if (quizIds.length === 0) return { sessions: [] };

    const { data, error } = await db
      .from("game_sessions")
      .select("id, pin, status, player_count, created_at, quizzes(title)")
      .in("quiz_id", quizIds)
      .order("created_at", { ascending: false })
      .limit(20);

    if (error) throw dbError(error);

    const rows = (data ?? []) as unknown as {
      id: string;
      pin: string;
      status: GameStatus;
      player_count: number;
      created_at: string;
      quizzes: { title: string } | null;
    }[];

    const sessions: AdminSessionListItem[] = rows.map((row) => ({
      id: row.id,
      pin: row.pin,
      status: row.status,
      playerCount: row.player_count,
      createdAt: row.created_at,
      quizTitle: row.quizzes?.title ?? "Kvíz",
    }));

    return { sessions };
  });
}
