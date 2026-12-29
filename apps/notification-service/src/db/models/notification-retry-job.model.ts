import {
  DataTypes,
  Model,
  InferAttributes,
  InferCreationAttributes,
  CreationOptional,
} from "sequelize";
import { sequelize } from "../sequelize";
import type {
  OriginalKafkaMessage,
  FailureCategory,
} from "../../kafka/retry.types";

export enum RetryJobStatus {
  PENDING = "PENDING",
  PROCESSING = "PROCESSING",
  COMPLETED = "COMPLETED",
  DEAD_LETTERED = "DEAD_LETTERED",
  DLQ_PENDING = "DLQ_PENDING",
  DLQ_PROCESSING = "DLQ_PROCESSING",
}

export class NotificationRetryJob extends Model<
  InferAttributes<NotificationRetryJob>,
  InferCreationAttributes<NotificationRetryJob>
> {
  declare id: CreationOptional<string>;

  declare consumerGroup: string;

  declare sourceTopic: string;
  declare sourcePartition: number;

  // PostgreSQL BIGINT must be represented as a string.
  declare sourceOffset: string;

  declare originalMessage: OriginalKafkaMessage;

  declare status: CreationOptional<RetryJobStatus>;
  declare attempts: CreationOptional<number>;

  declare nextAttemptAt: Date;
  declare lockedUntil: Date | null;
  declare claimToken: string | null;

  declare failureCategory: CreationOptional<FailureCategory | null>;
  declare lastErrorCode: string | null;
  declare completedAt: Date | null;

  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;
}

NotificationRetryJob.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },

    consumerGroup: {
      type: DataTypes.STRING,
      allowNull: false,
    },

    sourceTopic: {
      type: DataTypes.STRING,
      allowNull: false,
    },

    sourcePartition: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    sourceOffset: {
      type: DataTypes.BIGINT,
      allowNull: false,
    },

    originalMessage: {
      type: DataTypes.JSONB,
      allowNull: false,
    },

    status: {
      type: DataTypes.ENUM(...Object.values(RetryJobStatus)),
      allowNull: false,
      defaultValue: RetryJobStatus.PENDING,
    },

    attempts: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 1,
    },

    failureCategory: {
      type: DataTypes.STRING(32),
      allowNull: true,
      defaultValue: null,
      validate: {
        isIn: [["PERMANENT", "RETRY_EXHAUSTED"]],
      },
    },

    nextAttemptAt: {
      type: DataTypes.DATE,
      allowNull: false,
    },

    lockedUntil: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    claimToken: {
      type: DataTypes.UUID,
      allowNull: true,
    },

    lastErrorCode: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    completedAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    createdAt: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },

    updatedAt: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    sequelize,
    tableName: "notification_retry_jobs",
    timestamps: true,
    indexes: [
      {
        name: "notification_retry_jobs_source_unique",
        unique: true,
        fields: [
          "consumerGroup",
          "sourceTopic",
          "sourcePartition",
          "sourceOffset",
        ],
      },
      {
        name: "notification_retry_jobs_due_idx",
        fields: ["status", "nextAttemptAt"],
      },
      {
        name: "notification_retry_jobs_lease_idx",
        fields: ["status", "lockedUntil"],
      },
    ],
  },
);
