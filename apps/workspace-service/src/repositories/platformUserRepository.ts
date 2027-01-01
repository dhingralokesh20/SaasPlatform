import { QueryTypes } from "sequelize";
import { sequelize } from "../db/sequelize";
import { PlatformUser } from "../db/models/platform-user.model";
import { RepositoryOptions } from "../types/repository.types";
import { BaseRepository } from "./base.repository";

export class PlatformUserRepository extends BaseRepository<PlatformUser> {
  constructor() {
    super(PlatformUser);
  }

  async findPlatformUserById(userId: string, options?: RepositoryOptions) {
    return this.findOne({ userId }, options);
  }

  /**
   * Inserts the projection only if no row exists for the user. An existing
   * row is never overwritten: it is at least as new as a registration event
   * (it came from this event, a replay of it, or a later reconciliation).
   * Returns true when a row was created.
   */
  async createIfAbsent(
    data: {
      userId: string;
      email: string;
      firstName: string | null;
      lastName: string | null;
      status: PlatformUser["status"];
    },
    options?: RepositoryOptions,
  ): Promise<boolean> {
    const rows = await sequelize.query<{ userId: string }>(
      `INSERT INTO platform_users
         ("userId", email, "firstName", "lastName", "profilePic", status, "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, NULL, $5, NOW(), NOW())
       ON CONFLICT ("userId") DO NOTHING
       RETURNING "userId"`,
      {
        bind: [data.userId, data.email, data.firstName, data.lastName, data.status],
        type: QueryTypes.SELECT,
        transaction: options?.transaction,
      },
    );

    return rows.length > 0;
  }
}

export const platformUserRepository = new PlatformUserRepository();
