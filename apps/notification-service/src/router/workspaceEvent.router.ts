import { handleInvitationCreated } from "../handlers/workspace/invitation.handler";
import type { ValidatedEvent } from "@worksphere/shared-contracts";
import { PermanentEventError } from "../consumers/eventMessage";

export async function handleWorkspaceEvent(event: ValidatedEvent) {
  switch (event.eventType) {
    case "INVITATION_CREATED":
      await handleInvitationCreated(event);
      break;
    default:
      throw new PermanentEventError("unsupported_route");
  }
}
