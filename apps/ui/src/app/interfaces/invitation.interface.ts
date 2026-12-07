export interface InvitationOrganization {
  id: string;
  name: string;
}

export interface InvitationContext {
  email: string;
  organization: InvitationOrganization;
  expiresAt: string;
  authenticated: boolean;
  emailMatches: boolean;
  currentUserEmail?: string;
}
