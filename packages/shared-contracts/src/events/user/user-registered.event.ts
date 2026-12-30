import { EventEnvelope } from "../base.event";

export type UserAccountStatus = "ACTIVE" | "INACTIVE" | "SUSPENDED";

export interface UserRegisteredPayload {
  userId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  status: UserAccountStatus;
}

export type UserRegisteredEvent =
  EventEnvelope<UserRegisteredPayload> & {
    eventType: "USER_REGISTERED";
    aggregateType: "USER";
  };
