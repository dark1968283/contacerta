"use server";

import { cookies } from "next/headers";
import { randomUUID } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { ANALYTICS_COOKIES as C, accountChoice, accountCookie, analyticsEnabled, isPublicPage, marketingSession, validVisitId, type Choice } from "@/lib/analytics-preferences";
import { captureMarketingPage } from "@/lib/product-analytics";
import { trackScreenOpened } from "@/app/product-analytics-actions";

const cookieOptions = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: 180*86400 };
type Screen = "/" | "/signup" | "/login" | "/verificar-email" | "onboarding" | "dashboard" | "privacy";
function known(screen: string): screen is Screen { return isPublicPage(screen) || ["onboarding","dashboard","privacy"].includes(screen); }

async function context(screen: Screen) {
  const jar = cookies();
  let userId: string | null = null;
  if (!isPublicPage(screen)) {
    const {data:{user}} = await createClient().auth.getUser();
    userId = user?.id ?? null;
  }
  return {jar, userId};
}
export async function getAnalyticsPreference(screen: Screen): Promise<Choice | "unknown" | "disabled"> {
  if (!analyticsEnabled() || !known(screen)) return "disabled";
  try {
    const {jar,userId} = await context(screen);
    if ((screen === "dashboard" || screen === "onboarding") && !userId) return "disabled";
    if (userId) return accountChoice(jar.get(C.account)?.value,userId,process.env.POSTHOG_HASH_SECRET!) ?? "unknown";
    const choice = jar.get(C.choice)?.value;
    return choice === "yes" || choice === "no" ? choice : "unknown";
  } catch { return "disabled"; }
}
export async function saveAnalyticsPreference(screen: Screen, choice: Choice): Promise<boolean> {
  if (!analyticsEnabled() || !known(screen) || (choice !== "yes" && choice !== "no")) return false;
  try {
    const {jar,userId} = await context(screen);
    if ((screen === "dashboard" || screen === "onboarding") && !userId) return false;
    if (userId) {
      jar.set(C.account, accountCookie(userId, choice, process.env.POSTHOG_HASH_SECRET!), cookieOptions);
    } else {
      jar.set(C.choice, choice, cookieOptions);
      if (choice === "no") { jar.delete(C.visitor); jar.delete(C.session); }
    }
    if (screen === "privacy" && choice === "no") {
      // Revoking in privacy settings also turns off anonymous analytics on this browser.
      jar.set(C.choice,"no",cookieOptions); jar.delete(C.visitor); jar.delete(C.session);
    }
    return true;
  } catch { return false; }
}
export async function trackPublicPage(page: Screen, visitId: string): Promise<void> {
  if (!analyticsEnabled() || !isPublicPage(page) || !validVisitId(visitId)) return;
  try {
    const jar = cookies();
    if (jar.get(C.choice)?.value !== "yes") return;
    let visitor = jar.get(C.visitor)?.value;
    if (!validVisitId(visitor)) { visitor = randomUUID(); jar.set(C.visitor, visitor, cookieOptions); }
    const session = marketingSession(jar.get(C.session)?.value);
    jar.set(C.session, session, { ...cookieOptions, maxAge: 30*60 });
    await captureMarketingPage(page, visitor, session.split(".")[0]!, visitId);
  } catch { /* analytics is optional */ }
}
export async function trackConsentedScreen(screen: "onboarding" | "dashboard"): Promise<void> {
  if (screen !== "onboarding" && screen !== "dashboard") return;
  await trackScreenOpened(screen);
}