export const WORKSPACE_APIS = {
  INVITATION_ACCEPT_CONTEXT: '/invitation/accept-context',
  INVITATION_ACCEPT: '/invitation/accept',
  ORGANIZATION_LIST: '/organization/list',
  ORGANIZATION_CREATE: '/organization/create',
  invitationCreate: (organizationId: string) => `/invitation/${organizationId}/create`,
  invitationList: (organizationId: string) => `/invitation/${organizationId}/list`,
  invitationRevoke: (organizationId: string, invitationId: string) =>
    `/invitation/${organizationId}/${invitationId}/revoke`,
  invitationResend: (organizationId: string, invitationId: string) =>
    `/invitation/${organizationId}/${invitationId}/resend`,
} as const;
