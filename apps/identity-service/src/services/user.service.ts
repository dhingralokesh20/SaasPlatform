import { AppError } from "../errors/AppError";
import { ErrorMessage, HttpErrorStatusCode } from "../errors/ErrorConfig";
import { UserRepository } from "../repositories/user.repository";
import { generateAccessToken } from "../utils/jwt";

const userRepository = new UserRepository();

export class UserService {
  async checkUserExists(email: string) {
    const user = await userRepository.findUserByEmail(
      email.trim().toLowerCase(),
    );

    return {
      exists: !!user,
    };
  }
}
