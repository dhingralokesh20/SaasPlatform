export const HttpErrorStatusCode = {
  BAD_REQUEST: 400,
  INVALID_OPERATION: 500,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  CONFLICT: 409,
  NOT_FOUND: 404,
  GONE: 410,
  TOO_MANY_REQUESTS: 429,
  LOCKED: 423,
};

export const ErrorMessage = {
  SOMETHING_WENT_WRONG: "Something went wrong, please try again.",
  UNAUTHORIZED: "Please login to access the resource.",

  ORGANIZATION_SLUG_EXISTS: "Organization slug already exists.",
  PLATFORM_USER_NOT_FOUND: "Platform user not found.",
  PLATFORM_USER_INACTIVE: "Platform user is not active.",
  IDEMPOTENCY_KEY_REQUIRED: "Idempotency-Key header is required.",
  IDEMPOTENCY_REQUEST_IN_PROGRESS:
    "A request with this idempotency key is already in progress.",
  ORGANIZATION_NOT_FOUND: "Organization not found.",
  ORGANIZATION_MEMBERSHIP_NOT_FOUND:
    "You are not a member of this organization.",
  INVITATION_VALIDATION_FAILED: "One or more invitations could not be created.",
  INVITATION_NOT_FOUND: "This invitation is invalid or has expired.",
  INVITATION_EXPIRED: "This invitation has expired.",
  INVITATION_EMAIL_MISMATCH:
    "This invitation was sent to a different email address.",
  ALREADY_MEMBER: "You are already a member of this organization.",
  USER_PROJECTION_UNAVAILABLE:
    "Please try again in a few moments. If the issue persists, please contact your administrator.",
  INVITATION_REVOKED: "This invitation has been revoked.",
  INVITATION_ALREADY_ACCEPTED: "This invitation has already been accepted.",
  INVITATION_NOT_PENDING: "Only pending invitations can be changed.",
  INVITATION_CONFLICT:
    "The invitation was changed by another request. Please refresh and try again.",
  INVITATION_RESEND_COOLDOWN: "Please wait before resending this invitation.",
  INVITATION_RESEND_LIMIT_REACHED:
    "This invitation has been resent too many times. Revoke it and send a new invitation.",
  ORGANIZATION_INACTIVE: "This organization is no longer active.",
  MEMBERSHIP_SUSPENDED:
    "Your membership in this organization is suspended. Please contact an organization administrator.",
  RATE_LIMIT_EXCEEDED: "Too many requests. Please try again later.",
};

export const ErrorCode = {
  UNAUTHORIZED: "UNAUTHORIZED",

  ORGANIZATION_SLUG_EXISTS: "ORGANIZATION_SLUG_EXISTS",
  PLATFORM_USER_NOT_FOUND: "PLATFORM_USER_NOT_FOUND",
  PLATFORM_USER_INACTIVE: "PLATFORM_USER_INACTIVE",
  ORGANIZATION_NOT_FOUND: "ORGANIZATION_NOT_FOUND",
  IDEMPOTENCY_KEY_REQUIRED: "IDEMPOTENCY_KEY_REQUIRED",
  IDEMPOTENCY_REQUEST_IN_PROGRESS: "IDEMPOTENCY_REQUEST_IN_PROGRESS",
  ORGANIZATION_MEMBERSHIP_NOT_FOUND: "ORGANIZATION_MEMBERSHIP_NOT_FOUND",
  INVITATION_VALIDATION_FAILED: "INVITATION_VALIDATION_FAILED",
  INVITATION_NOT_FOUND: "INVITATION_NOT_FOUND",
  INVITATION_EXPIRED: "INVITATION_EXPIRED",
  INVITATION_EMAIL_MISMATCH: "INVITATION_EMAIL_MISMATCH",
  ALREADY_MEMBER: "ALREADY_MEMBER",
  USER_PROJECTION_UNAVAILABLE: "USER_PROJECTION_UNAVAILABLE",
  INVITATION_REVOKED: "INVITATION_REVOKED",
  INVITATION_ALREADY_ACCEPTED: "INVITATION_ALREADY_ACCEPTED",
  INVITATION_NOT_PENDING: "INVITATION_NOT_PENDING",
  INVITATION_CONFLICT: "INVITATION_CONFLICT",
  INVITATION_RESEND_COOLDOWN: "INVITATION_RESEND_COOLDOWN",
  INVITATION_RESEND_LIMIT_REACHED: "INVITATION_RESEND_LIMIT_REACHED",
  ORGANIZATION_INACTIVE: "ORGANIZATION_INACTIVE",
  MEMBERSHIP_SUSPENDED: "MEMBERSHIP_SUSPENDED",
  RATE_LIMIT_EXCEEDED: "RATE_LIMIT_EXCEEDED",
};

export const UnauthorizedError = {
  message: ErrorMessage.UNAUTHORIZED,
  statusCode: HttpErrorStatusCode.UNAUTHORIZED,
  code: ErrorCode.UNAUTHORIZED,
};

export const OrganizationSlugExistsError = {
  message: ErrorMessage.ORGANIZATION_SLUG_EXISTS,
  statusCode: HttpErrorStatusCode.CONFLICT,
  code: ErrorCode.ORGANIZATION_SLUG_EXISTS,
};

export const PlatformUserNotFoundError = {
  message: ErrorMessage.PLATFORM_USER_NOT_FOUND,
  statusCode: HttpErrorStatusCode.NOT_FOUND,
  code: ErrorCode.PLATFORM_USER_NOT_FOUND,
};

export const PlatformUserInactiveError = {
  message: ErrorMessage.PLATFORM_USER_INACTIVE,
  statusCode: HttpErrorStatusCode.FORBIDDEN,
  code: ErrorCode.PLATFORM_USER_INACTIVE,
};

export const IdempotencyKeyRequiredError = {
  message: ErrorMessage.IDEMPOTENCY_KEY_REQUIRED,
  statusCode: HttpErrorStatusCode.BAD_REQUEST,
  code: ErrorCode.IDEMPOTENCY_KEY_REQUIRED,
};

export const IdempotencyRequestInProgressError = {
  message: ErrorMessage.IDEMPOTENCY_REQUEST_IN_PROGRESS,
  statusCode: HttpErrorStatusCode.CONFLICT,
  code: ErrorCode.IDEMPOTENCY_REQUEST_IN_PROGRESS,
};

export const OrganizationNotFoundError = {
  message: ErrorMessage.ORGANIZATION_NOT_FOUND,
  statusCode: HttpErrorStatusCode.NOT_FOUND,
  code: ErrorCode.ORGANIZATION_NOT_FOUND,
};

export const OrganizationMembershipNotFoundError = {
  message: ErrorMessage.ORGANIZATION_MEMBERSHIP_NOT_FOUND,
  statusCode: HttpErrorStatusCode.FORBIDDEN,
  code: ErrorCode.ORGANIZATION_MEMBERSHIP_NOT_FOUND,
};

export const InvitationValidationFailedError = {
  message: ErrorMessage.INVITATION_VALIDATION_FAILED,
  statusCode: HttpErrorStatusCode.BAD_REQUEST,
  code: ErrorCode.INVITATION_VALIDATION_FAILED,
};

export const InvitationNotFoundError = {
  message: ErrorMessage.INVITATION_NOT_FOUND,
  statusCode: HttpErrorStatusCode.NOT_FOUND,
  code: ErrorCode.INVITATION_NOT_FOUND,
};

export const InvitationExpiredError = {
  message: ErrorMessage.INVITATION_EXPIRED,
  statusCode: HttpErrorStatusCode.GONE,
  code: ErrorCode.INVITATION_EXPIRED,
};

export const InvitationEmailMismatchError = {
  message: ErrorMessage.INVITATION_EMAIL_MISMATCH,
  statusCode: HttpErrorStatusCode.FORBIDDEN,
  code: ErrorCode.INVITATION_EMAIL_MISMATCH,
};

export const AlreadyMemberError = {
  message: ErrorMessage.ALREADY_MEMBER,
  statusCode: HttpErrorStatusCode.CONFLICT,
  code: ErrorCode.ALREADY_MEMBER,
};

export const UserProjectionUnavailableError = {
  message: ErrorMessage.USER_PROJECTION_UNAVAILABLE,
  statusCode: HttpErrorStatusCode.CONFLICT,
  code: ErrorCode.USER_PROJECTION_UNAVAILABLE,
};

export const InvitationRevokedError = {
  message: ErrorMessage.INVITATION_REVOKED,
  statusCode: HttpErrorStatusCode.GONE,
  code: ErrorCode.INVITATION_REVOKED,
};

export const InvitationAlreadyAcceptedError = {
  message: ErrorMessage.INVITATION_ALREADY_ACCEPTED,
  statusCode: HttpErrorStatusCode.CONFLICT,
  code: ErrorCode.INVITATION_ALREADY_ACCEPTED,
};

export const InvitationNotPendingError = {
  message: ErrorMessage.INVITATION_NOT_PENDING,
  statusCode: HttpErrorStatusCode.CONFLICT,
  code: ErrorCode.INVITATION_NOT_PENDING,
};

export const InvitationConflictError = {
  message: ErrorMessage.INVITATION_CONFLICT,
  statusCode: HttpErrorStatusCode.CONFLICT,
  code: ErrorCode.INVITATION_CONFLICT,
};

export const InvitationResendCooldownError = {
  message: ErrorMessage.INVITATION_RESEND_COOLDOWN,
  statusCode: HttpErrorStatusCode.TOO_MANY_REQUESTS,
  code: ErrorCode.INVITATION_RESEND_COOLDOWN,
};

export const InvitationResendLimitReachedError = {
  message: ErrorMessage.INVITATION_RESEND_LIMIT_REACHED,
  statusCode: HttpErrorStatusCode.TOO_MANY_REQUESTS,
  code: ErrorCode.INVITATION_RESEND_LIMIT_REACHED,
};

export const OrganizationInactiveError = {
  message: ErrorMessage.ORGANIZATION_INACTIVE,
  statusCode: HttpErrorStatusCode.FORBIDDEN,
  code: ErrorCode.ORGANIZATION_INACTIVE,
};

export const MembershipSuspendedError = {
  message: ErrorMessage.MEMBERSHIP_SUSPENDED,
  statusCode: HttpErrorStatusCode.FORBIDDEN,
  code: ErrorCode.MEMBERSHIP_SUSPENDED,
};

export const RateLimitExceededError = {
  message: ErrorMessage.RATE_LIMIT_EXCEEDED,
  statusCode: HttpErrorStatusCode.TOO_MANY_REQUESTS,
  code: ErrorCode.RATE_LIMIT_EXCEEDED,
};
