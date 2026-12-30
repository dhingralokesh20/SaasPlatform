import {
  CreationOptional,
  DataTypes,
  InferAttributes,
  InferCreationAttributes,
  Model,
} from "sequelize";
import { sequelize } from "../sequelize";

// Transactional inbox: records which Kafka events have been applied.
export class ProcessedEvent extends Model<
  InferAttributes<ProcessedEvent>,
  InferCreationAttributes<ProcessedEvent>
> {
  declare id: CreationOptional<string>;
  declare eventId: string;
  declare eventType: string;
  declare aggregateId: string | null;
  declare source: string;
  declare processedAt: CreationOptional<Date>;
}

ProcessedEvent.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },

    eventId: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
    },

    eventType: {
      type: DataTypes.STRING,
      allowNull: false,
    },

    aggregateId: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    source: {
      type: DataTypes.STRING,
      allowNull: false,
    },

    processedAt: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    sequelize,
    tableName: "processed_events",
    timestamps: false,
  },
);
