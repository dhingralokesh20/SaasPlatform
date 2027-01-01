/**
 * Accepts only same-origin, absolute in-app paths, so a crafted link such as
 * `/login?returnTo=https://evil.test` or `//evil.test` cannot turn the
 * post-login redirect into an open redirect. Browsers treat `/\` like `//`.
 */
export function safeReturnTo(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return null;
  }

  return value;
}

export function isInvitationReturnTo(value: string | null): boolean {
  return !!value && value.startsWith('/accept-invitation');
}
