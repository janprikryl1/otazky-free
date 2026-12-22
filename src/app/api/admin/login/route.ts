import type { UserRow } from "@/lib/types";
import { ApiError, asRecord, dbError, readJson, withApi } from "@/server/api";
import {
  burnPasswordCheck,
  startUserSession,
  verifyPassword,
} from "@/server/auth";
import { supabaseAdmin } from "@/server/supabase";
import { parseCredentials } from "@/server/validate";

const WRONG_CREDENTIALS = "Nesprávný e-mail nebo heslo.";

export async function POST(request: Request) {
  return withApi(async () => {
    const { email, password } = parseCredentials(
      asRecord(await readJson(request)),
    );

    const { data, error } = await supabaseAdmin()
      .from("users")
      .select("id, password_hash")
      .eq("email", email)
      .maybeSingle();

    if (error) throw dbError(error);

    const user = data as Pick<UserRow, "id" | "password_hash"> | null;

    if (!user) {
      await burnPasswordCheck(password);
      throw new ApiError(WRONG_CREDENTIALS, 401);
    }

    if (!(await verifyPassword(password, user.password_hash))) {
      throw new ApiError(WRONG_CREDENTIALS, 401);
    }

    await startUserSession(user.id);

    return { ok: true };
  });
}
