import { AuthContext } from '@convoy/authz';

export interface RequestAuth extends AuthContext {
  email: string;
  requestId: string;
}
