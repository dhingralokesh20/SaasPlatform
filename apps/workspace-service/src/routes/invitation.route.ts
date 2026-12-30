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
  invitationParamsSchema,
  listInvitationsQuerySchema,
  organizationParamsSchema,
} from "../validations/invitation.validation";
import { OrganizationMemberMiddleware } from "../middleware/organizationMember.middleware";
import { RateLimitMiddleware } from "../middleware/rateLimit.middleware";
import { RATE_LIMITS } from "../constants/rateLimit.constants";

// Every organization-scoped route re-checks, on the server, that the caller
// is an active member of an active organization; ids are validated first so
// malformed ids never reach PostgreSQL.
const organizationScoped = (paramsSchema = organizationParamsSchema) => [
  AuthMiddleware,
  validate(paramsSchema, "params"),
  ValidatePlatformUserMiddleware,
  OrganizationMemberMiddleware,
];

const InvitationRoutes = {
  basePath: "/invitation",

  routes: {
    "accept-context": {
      method: "get",
      handler: "getInvitationContext",
      middleware: [
        OptionalAuthMiddleware,
        RateLimitMiddleware("invitation-context", RATE_LIMITS.INVITATION_CONTEXT),
        validate(getInvitationContextSchema, "query"),
      ],
    },
    accept: {
      method: "post",
      handler: "acceptInvitation",
      // No ValidatePlatformUserMiddleware: acceptance reports a missing or
      // inactive projection with its own, more specific errors.
      middleware: [
        AuthMiddleware,
        RateLimitMiddleware("invitation-accept", RATE_LIMITS.INVITATION_ACCEPT),
        validate(acceptInvitationSchema),
      ],
    },
    ":organizationId": {
      create: {
        method: "post",
        handler: "createInvitations",
        middleware: [
          ...organizationScoped(),
          RateLimitMiddleware("invitation-create", RATE_LIMITS.INVITATION_CREATE),
          validate(createInvitationSchema),
        ],
      },
      list: {
        method: "get",
        handler: "listInvitations",
        middleware: [
          ...organizationScoped(),
          validate(listInvitationsQuerySchema, "query"),
        ],
      },
      ":invitationId": {
        revoke: {
          method: "post",
          handler: "revokeInvitation",
          middleware: [
            ...organizationScoped(invitationParamsSchema),
            RateLimitMiddleware("invitation-mutate", RATE_LIMITS.INVITATION_MUTATE),
          ],
        },
        resend: {
          method: "post",
          handler: "resendInvitation",
          middleware: [
            ...organizationScoped(invitationParamsSchema),
            RateLimitMiddleware("invitation-mutate", RATE_LIMITS.INVITATION_MUTATE),
          ],
        },
      },
    },
  },
};

export default InvitationRoutes;
