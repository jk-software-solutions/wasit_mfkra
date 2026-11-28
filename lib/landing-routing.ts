export type LandingRouteInput = {
  pathname: string;
  searchParams: URLSearchParams;
  hasSessionCookie: boolean;
};

const appIntentParams = ['login', 'register', 'ref', 'auth'] as const;

export function shouldServePublicLanding({ pathname, searchParams, hasSessionCookie }: LandingRouteInput) {
  if (pathname !== '/' || hasSessionCookie) return false;
  return !appIntentParams.some((name) => searchParams.has(name));
}
