import { isInvitationReturnTo, safeReturnTo } from './return-to';

describe('safeReturnTo', () => {
  it('keeps in-app paths including their query', () => {
    expect(safeReturnTo('/accept-invitation?token=abc')).toBe('/accept-invitation?token=abc');
    expect(safeReturnTo('/members')).toBe('/members');
  });

  it.each([null, undefined, '', 'dashboard', 'https://evil.test', '//evil.test', '/\\evil.test', 'javascript:alert(1)'])(
    'rejects %s',
    (value) => {
      expect(safeReturnTo(value)).toBeNull();
    },
  );

  it('recognizes invitation return paths', () => {
    expect(isInvitationReturnTo('/accept-invitation?token=x')).toBe(true);
    expect(isInvitationReturnTo('/dashboard')).toBe(false);
    expect(isInvitationReturnTo(null)).toBe(false);
  });
});
