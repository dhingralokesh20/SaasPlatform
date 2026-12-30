import { NextFunction, Request, Response } from "express";
import { AppError } from "../errors/AppError";
import { RateLimitExceededError } from "../errors/ErrorConfig";
import { rateLimitService } from "../services/rateLimit.service";
import { redisKeys } from "../utils/redisKeys";

/**
 * Per-client rate limit. Authenticated requests are keyed by user, others
 * by IP. Must run after the auth middleware to key by user.
 */
export const RateLimitMiddleware = (
  category: string,
  policy: { limit: number; windowSeconds: number },
) => {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const identifier = req.user?.userId
        ? `user:${req.user.userId}`
        : `ip:${req.ip ?? "unknown"}`;

      const result = await rateLimitService.consume({
        key: redisKeys.rateLimit(category, identifier),
        ...policy,
      });

      if (!result.allowed) {
        throw new AppError({
          ...RateLimitExceededError,
          data: { retryAfterSeconds: result.retryAfterSeconds },
        });
      }

      next();
    } catch (error) {
      next(error);
    }
  };
};
