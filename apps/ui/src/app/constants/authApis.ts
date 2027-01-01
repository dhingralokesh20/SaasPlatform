export const AUTH_APIS = {
  LOGIN: '/auth/login',
  REGISTER: '/auth/register',
  VERIFY_MFA: '/auth/verifyMFA',
  RESEND_MFA: '/auth/resendMFA',
  LOGOUT: '/auth/logout',
  ME: '/auth/me',
  REFRESH_TOKEN: '/auth/refreshToken',
  FORGOT_PASSWORD: '/auth/password/forget',
  RESET_PASSWORD: '/auth/password/reset',
  CHECK_USER: '/user/check',
} as const;