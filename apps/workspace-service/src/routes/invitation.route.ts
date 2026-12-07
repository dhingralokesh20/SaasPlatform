import {
  AuthMiddleware,
  OptionalAuthMiddleware,
} from "../middleware/auth.middleware";
import { ValidatePlatformUserMiddleware } from "../middleware/validatePlatformUser";
import { validate } from "../middleware/validate.middleware";
import {
  acceptInvitationSchema,
  createInvitationSchema,
  getInvitationContextSchema,
} from "../validations/invitation.validation";
import { OrganizationMemberMiddleware } from "../middleware/organizationMember.middleware";

const InvitationRoutes = {
  basePath: "/invitation",

  routes: {
    ":organizationId": {
      create: {
        method: "post",
        handler: "createInvitations",
        middleware: [
          AuthMiddleware,
          ValidatePlatformUserMiddleware,
          OrganizationMemberMiddleware,
          validate(createInvitationSchema),
        ],
      },
    },
    "accept-context": {
      method: "get",
      handler: "getInvitationContext",
      middleware: [
        OptionalAuthMiddleware,
        validate(getInvitationContextSchema, "query"),
      ],
    },
    accept: {
      method: "post",
      handler: "acceptInvitation",
      middleware: [AuthMiddleware, validate(acceptInvitationSchema)],
    },
  },
};

export default InvitationRoutes;
