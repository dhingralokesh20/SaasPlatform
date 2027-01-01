import { Injectable } from '@angular/core';
import { HttpParams } from '@angular/common/http';

import { HttpClientService } from '../api/httpClient';
import { WORKSPACE_APIS } from '../constants/workspaceApis';
import {
  AcceptInvitationResult,
  CreateInvitationsResult,
  InvitationContext,
  InvitationListItem,
  InvitationListResponse,
  InvitationStatusFilter,
  Organization,
} from '../interfaces/invitation.interface';
import { environment } from '../../environments/environment';

interface ApiResponse<T> {
  success: boolean;
  data: T;
}

@Injectable({
  providedIn: 'root',
})
export class InvitationService {
  private readonly baseUrl = environment.workspaceApiBaseUrl;

  constructor(private readonly http: HttpClientService) {}

  getInvitationContext(token: string) {
    const url = `${WORKSPACE_APIS.INVITATION_ACCEPT_CONTEXT}?token=${encodeURIComponent(token)}`;

    return this.http.get<ApiResponse<InvitationContext>>(url, this.baseUrl);
  }

  acceptInvitation(token: string) {
    return this.http.post<ApiResponse<AcceptInvitationResult>>(
      WORKSPACE_APIS.INVITATION_ACCEPT,
      { token },
      this.baseUrl,
    );
  }

  listOrganizations() {
    return this.http.get<ApiResponse<Organization[]>>(WORKSPACE_APIS.ORGANIZATION_LIST, this.baseUrl);
  }

  listInvitations(
    organizationId: string,
    status: InvitationStatusFilter | undefined,
    page: { limit: number; offset: number },
  ) {
    const params = new HttpParams({
      fromObject: {
        ...(status && { status }),
        limit: page.limit,
        offset: page.offset,
      },
    });

    return this.http.get<ApiResponse<InvitationListResponse>>(
      `${WORKSPACE_APIS.invitationList(organizationId)}?${params.toString()}`,
      this.baseUrl,
    );
  }

  createInvitations(organizationId: string, emails: string[]) {
    return this.http.post<ApiResponse<CreateInvitationsResult>>(
      WORKSPACE_APIS.invitationCreate(organizationId),
      { emails },
      this.baseUrl,
    );
  }

  revokeInvitation(organizationId: string, invitationId: string) {
    return this.http.post<ApiResponse<InvitationListItem>>(
      WORKSPACE_APIS.invitationRevoke(organizationId, invitationId),
      {},
      this.baseUrl,
    );
  }

  resendInvitation(organizationId: string, invitationId: string) {
    return this.http.post<ApiResponse<InvitationListItem>>(
      WORKSPACE_APIS.invitationResend(organizationId, invitationId),
      {},
      this.baseUrl,
    );
  }
}
