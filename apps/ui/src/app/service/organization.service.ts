import { Injectable } from '@angular/core';

import { HttpClientService } from '../api/httpClient';
import { WORKSPACE_APIS } from '../constants/workspaceApis';
import {
  CreateOrganizationInput,
  CreateOrganizationResult,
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
export class OrganizationService {
  private readonly baseUrl = environment.workspaceApiBaseUrl;

  constructor(private readonly http: HttpClientService) {}

  /** Active organizations the signed-in user is an active member of. */
  listOrganizations() {
    return this.http.get<ApiResponse<Organization[]>>(WORKSPACE_APIS.ORGANIZATION_LIST, this.baseUrl);
  }

  /**
   * The backend requires an Idempotency-Key; reusing the same key for a
   * retried submission makes a duplicate click or a retry after a network
   * failure return the original result instead of a second organization.
   */
  createOrganization(input: CreateOrganizationInput, idempotencyKey: string) {
    return this.http.post<ApiResponse<CreateOrganizationResult>>(
      WORKSPACE_APIS.ORGANIZATION_CREATE,
      input,
      this.baseUrl,
      { 'Idempotency-Key': idempotencyKey },
    );
  }
}
