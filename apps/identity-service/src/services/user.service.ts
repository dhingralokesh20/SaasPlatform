import { AppError } from "../errors/AppError";
import { RateLimitExceededError } from "../errors/ErrorConfig";
import { RATE_LIMITS } from "../constants/rateLimitContants";
import { UserRepository } from "../repositories/user.repository";
import { rateLimitKey } from "../utils/redisKeys";
import { rateLimitService } from "./rateLimit.service";

const userRepository = new UserRepository();

export class UserService {
  // Public endpoint that reveals whether an account exists, so it is
  // throttled per client to limit bulk email enumeration.
  async checkUserExists(email: string, clientIp: string = "unknown") {
    const result = await rateLimitService.consume({
      key: rateLimitKey("check-user", clientIp),
      limit: RATE_LIMITS.CHECK_USER.limit,
      windowSeconds: RATE_LIMITS.CHECK_USER.windowSeconds,
    });

    if (!result.allowed) {
      throw new AppError({
        ...RateLimitExceededError,
        data: {
          retryAfterSeconds: result.retryAfterSeconds,
        },
      });
    }

    const user = await userRepository.findUserByEmail(
      email.trim().toLowerCase(),
    );

    return {
      exists: !!user,
    };
  }
}
