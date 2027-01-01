export const RATE_LIMITS = {
  INVITATION_CREATE: {
    limit: 20,
    windowSeconds: 60 * 60,
  },

  INVITATION_MUTATE: {
    limit: 60,
    windowSeconds: 15 * 60,
  },

  INVITATION_CONTEXT: {
    limit: 60,
    windowSeconds: 15 * 60,
  },

  INVITATION_ACCEPT: {
    limit: 10,
    windowSeconds: 15 * 60,
  },
} as const;

export const INVITATION_RESEND_POLICY = {
  cooldownSeconds: 60,
  maxResends: 5,
} as const;
