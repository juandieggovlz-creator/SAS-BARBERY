export function resolveGoogleOAuthEndpoints(requestUrl: URL, configuredAppUrl?: string) {
  const appUrl = new URL(configuredAppUrl || requestUrl.origin)
  const canonicalStartUrl = requestUrl.origin === appUrl.origin
    ? null
    : new URL(`${requestUrl.pathname}${requestUrl.search}`, appUrl)

  return {
    appUrl,
    canonicalStartUrl,
    callbackUri: new URL('/api/auth/callback/google', appUrl).toString(),
  }
}
