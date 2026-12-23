import { NextResponse, type NextRequest } from "next/server";

// Secure Auth submits native forms to their page URL. Keep the existing
// same-origin, owner and factor checks in the route handlers.
export function proxy(request: NextRequest) {
  if (request.method !== "POST") return NextResponse.next();
  const path = request.nextUrl.pathname;
  if (path !== "/login" && path !== "/login/2fa") return NextResponse.next();
  const target = request.nextUrl.clone();
  target.pathname = path === "/login" ? "/api/auth/login/start-form" : "/api/auth/login/verify-2fa-form";
  return NextResponse.rewrite(target);
}
export const config = { matcher: ["/login", "/login/2fa"] };
