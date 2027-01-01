export interface InvitationOrganization {
  id: string;
  name: string;
}

export interface InvitationContext {
  invitationId: string;
  email: string;
  organization: InvitationOrganization;
  expiresAt: string;
  authenticated: boolean;
  emailMatches: boolean;
  currentUserEmail?: string;
}

export interface AcceptInvitationResult {
  membershipId: string;
  organizationId: string;
  alreadyAccepted: boolean;
}

export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED' | 'DECLINED' | 'INVALID';

export type InvitationStatusFilter = 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED';

export interface InvitationListItem {
  id: string;
  organizationId: string;
  email: string;
  status: InvitationStatus;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  lastSentAt: string;
  resendCount: number;
  createdAt: string;
  invitedBy: { membershipId: string; email: string | null };
}

export interface InvitationListResponse {
  items: InvitationListItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface CreateInvitationsResult {
  total: number;
  invited: number;
  skipped: number;
  results: Array<{ email: string; status: 'INVITED'; invitationId: string }>;
}

export type RecipientErrorCode =
  | 'INVALID_EMAIL'
  | 'SELF_INVITATION'
  | 'ALREADY_MEMBER'
  | 'MEMBERSHIP_SUSPENDED'
  | 'ALREADY_INVITED';

export interface RecipientError {
  email: string;
  code: RecipientErrorCode;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  status: string;
  description?: string | null;
}

export interface CreateOrganizationInput {
  name: string;
  slug: string;
  description?: string;
}

export interface CreateOrganizationResult {
  organization: Organization;
  membership: { id: string; organizationId: string; status: string };
}

export interface ApiErrorBody {
  success: false;
  code?: string;
  message?: string;
  data?: unknown;
}
