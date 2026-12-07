import { Transaction, LOCK } from "sequelize";

export interface RepositoryOptions {
  transaction?: Transaction;
  lock?: LOCK;
}
