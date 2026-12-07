import { Injectable } from '@angular/core';

import { HttpClientService } from '../api/httpClient';
import { WORKSPACE_APIS } from '../constants/workspaceApis';
import { InvitationContext } from '../interfaces/invitation.interface';
import { environment } from '../../environments/environment';

interface ApiResponse<T> {
  success: boolean;
  data: T;
}

@Injectable({
  providedIn: 'root',
})
export class InvitationService {
  constructor(private readonly http: HttpClientService) {}

  getInvitationContext(token: string) {
    const url = `${WORKSPACE_APIS.INVITATION_ACCEPT_CONTEXT}?token=${encodeURIComponent(token)}`;

    return this.http.get<ApiResponse<InvitationContext>>(
      url,
      environment.workspaceApiBaseUrl,
    );
  }
}
