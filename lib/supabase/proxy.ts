import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./config";

const AUTH_TIMEOUT_MS = 8_000;

async function fetchWithAuthTimeout(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const requestSignal =
    init?.signal ?? (input instanceof Request ? input.signal : undefined);
  const controller = new AbortController();
  const abortFromRequest = () => controller.abort();

  if (requestSignal?.aborted) {
    controller.abort();
  } else {
    requestSignal?.addEventListener("abort", abortFromRequest, { once: true });
  }

  const timeout = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);

  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
    requestSignal?.removeEventListener("abort", abortFromRequest);
  }
}

export async function updateSession(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isPublic =
    pathname.startsWith("/login") ||
    pathname.startsWith("/auth/") ||
    pathname.startsWith("/_next/") ||
    pathname === "/favicon.ico";

  // Public pages and auth callbacks must not wait for a Supabase network call.
  if (isPublic) return NextResponse.next();

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: { fetch: fetchWithAuthTimeout },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (...args: any[]) => {
        const cookiesToSet = Array.isArray(args[0]) ? args[0] : [];
        cookiesToSet.forEach(({ name, value }: any) => {
          request.cookies.set(name, value);
        });
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }: any) => {
          response.cookies.set(name, value, options);
        });
      },
    } as any,
  });

  let claims: any = null;
  try {
    const { data, error } = await supabase.auth.getClaims();
    if (!error) claims = data?.claims ?? null;
  } catch {
    // Fail closed, but do not let an unavailable Auth endpoint stall the
    // request until Vercel's function timeout.
    return new NextResponse(
      "Authentication service is temporarily unavailable. Please try again.",
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": "5",
        },
      }
    );
  }

  if (!claims) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }

  return response;
}
