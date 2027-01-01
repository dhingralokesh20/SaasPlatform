export const redisKeys = {
  organizationIdempotency: (
    userId: string,
    idempotencyKey: string,
  ) => `idempotency:organization:${userId}:${idempotencyKey}`,

  rateLimit: (category: string, identifier: string) =>
    `rate-limit:workspace:${category}:${identifier}`,
};
