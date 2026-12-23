import { UniqueConstraintError } from "sequelize";
import { Email } from "../../db/models/email.model";
import { EmailStatus } from "../../constants/emailConstants";
import { BaseRepository } from "./base.repository";

class EmailRepository extends BaseRepository<Email> {
  constructor() {
    super(Email);
  }

  async findByEventId(eventId: string) {
    return this.findOne({
      eventId,
    });
  }

  async findPendingEmails(limit = 10) {
    return Email.findAll({
      where: {
        status: EmailStatus.PENDING,
      },
      order: [["createdAt", "ASC"]],
      limit,
    });
  }

  async markProcessing(id: string) {
    return this.update(
      {
        id,
      },
      {
        status: EmailStatus.PROCESSING,
        processedAt: new Date(),
      },
    );
  }

  async markSent(id: string, providerMessageId?: string) {
    return this.update(
      {
        id,
      },
      {
        status: EmailStatus.SENT,
        providerMessageId,
        sentAt: new Date(),
      },
    );
  }

  async markFailed(id: string, error: string) {
    return this.update(
      {
        id,
      },
      {
        status: EmailStatus.FAILED,
        lastError: error,
      },
    );
  }

  /**
   * Idempotent by eventId, so a redelivered event returns the email already
   * queued instead of failing on the unique constraint (which would make the
   * Kafka consumer retry the message indefinitely). Concurrent deliveries can
   * both pass the lookup; the one that loses the insert returns the winner's row.
   */
  async createIfNotExists(data: NewEmail) {
    const existing = await this.findByEventId(data.eventId);

    if (existing) {
      return existing;
    }

    try {
      return await this.create(data);
    } catch (error) {
      if (!isEventIdConflict(error)) {
        throw error;
      }

      const conflicting = await this.findByEventId(data.eventId);

      if (!conflicting) {
        throw error;
      }

      return conflicting;
    }
  }
}

type NewEmail = Pick<
  Email,
  "eventId" | "type" | "to" | "template" | "payload" | "metadata"
> & { status: EmailStatus };

// Postgres reports the violated columns in `fields`; only the eventId
// constraint means "already queued". Anything else (e.g. the primary key) is a
// real error.
const isEventIdConflict = (error: unknown) => {
  if (!(error instanceof UniqueConstraintError)) {
    return false;
  }

  const fields = Object.keys(error.fields ?? {});

  return fields.length === 1 && fields[0] === "eventId";
};

export const emailRepository = new EmailRepository();
