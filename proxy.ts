import { NextRequest, NextResponse } from 'next/server';
import { shouldServePublicLanding } from '@/lib/landing-routing';

const sessionCookieName = 'wasit_session';

export function proxy(request: NextRequest) {
  if (!shouldServePublicLanding({
    pathname: request.nextUrl.pathname,
    searchParams: request.nextUrl.searchParams,
    hasSessionCookie: request.cookies.has(sessionCookieName),
  })) {
    return NextResponse.next();
  }

  const landing = request.nextUrl.clone();
  landing.pathname = '/marketing-v2/index.html';
  landing.search = '';
  return NextResponse.rewrite(landing);
}

export const config = { matcher: ['/'] };
