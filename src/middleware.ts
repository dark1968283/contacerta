import { NextResponse, type NextRequest } from "next/server";

// PREVIEW ONLY. No database, auth, transactions, or write endpoints.
export function middleware(request: NextRequest) {
  if (process.env.VERCEL_ENV === "production") return new NextResponse("Demo only", { status: 503 });
  if (request.method !== "GET" && request.method !== "HEAD") return new NextResponse("Read-only demo", { status: 405 });
  const path = request.nextUrl.pathname;
  if (path.startsWith("/api/") || path.startsWith("/auth/")) return new NextResponse("Unavailable in demo", { status: 404 });
  if (path === "/dashboard") return NextResponse.next();
  return NextResponse.redirect(new URL("/dashboard", request.url));
}
export const config = {matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.json|manifest.webmanifest|sw.js|icons/|images/|animations/|screenshots/|download/|\\.well-known/|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|txt|xml|woff2?)$).*)"]};
