
import type { EventDomain } from "./retry.types";
import type { EventRouter } from "../consumers/eventMessage";

import { handleIdentityEvent } from "../router/identityEvent.router";
import { handleWorkspaceEvent } from "../router/workspaceEvent.router";

export interface NotificationWorkerConfig {
  domain: EventDomain;
  consumer: string;
  consumerGroup: string;
  route: EventRouter;
}

export const NOTIFICATION_WORKERS: Record<
  EventDomain,
  NotificationWorkerConfig
> = {
  identity: {
    domain: "identity",
    consumer: "notification",
    consumerGroup: "notification-identity-service",
    route: handleIdentityEvent,
  },

  workspace: {
    domain: "workspace",
    consumer: "notification",
    consumerGroup: "notification-workspace-service",
    route: handleWorkspaceEvent,
  },
};
