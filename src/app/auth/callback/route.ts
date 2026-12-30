import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { postAuthPath } from "@/lib/supabase/post-auth";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");

  if (code) {
    const supabase = createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      // Link de "Esqueci a palavra-passe": vai directo criar a nova.
      if (searchParams.get("next") === "/nova-senha") {
        return NextResponse.redirect(`${origin}/nova-senha`);
      }

      return NextResponse.redirect(origin + await postAuthPath(supabase));
    }
  }

  if (searchParams.get("next") === "/nova-senha") {
    return NextResponse.redirect(`${origin}/esqueci-senha?expirado=1`);
  }
  return NextResponse.redirect(`${origin}/login`);
}
