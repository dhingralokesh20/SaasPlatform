export interface User {
  id: string;
  email: string;
  username?: string;
  firstName?: string;
  lastName?: string;
}

export interface CheckUserExistsResponse {
  exists: boolean;
}