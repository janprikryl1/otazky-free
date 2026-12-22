import { ApiError, asRecord, dbError, readJson, withApi } from "@/server/api";
import { hashPassword, startUserSession } from "@/server/auth";
import { supabaseAdmin } from "@/server/supabase";
import { parseRegistration } from "@/server/validate";

/**
 * Quizzes from before accounts existed have no owner. The first account
 * takes them over, so the original moderator keeps their work.
 */
async function adoptOrphanQuizzes(userId: string) {
  const db = supabaseAdmin();

  const { data, error } = await db.from("users").select("id").limit(2);
  if (error) throw dbError(error);
  if ((data ?? []).length !== 1) return;

  const { error: updateError } = await db
    .from("quizzes")
    .update({ owner_id: userId })
    .is("owner_id", null);

  if (updateError) throw dbError(updateError);
}

export async function POST(request: Request) {
  return withApi(async () => {
    const { email, password, name } = parseRegistration(
      asRecord(await readJson(request)),
    );

    const { data, error } = await supabaseAdmin()
      .from("users")
      .insert({ email, name, password_hash: await hashPassword(password) })
      .select("id")
      .single();

    if (error?.code === "23505") {
      throw new ApiError(
        "Účet s tímto e-mailem už existuje. Zkus se přihlásit.",
        409,
      );
    }
    if (error) throw dbError(error);

    await adoptOrphanQuizzes(data.id);
    await startUserSession(data.id);

    return { ok: true };
  });
}
