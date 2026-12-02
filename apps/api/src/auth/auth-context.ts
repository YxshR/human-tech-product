import { AuthContext } from '@convoy/authz';

export interface RequestAuth extends AuthContext {
  email: string;
  requestId: string;
  /** The identity the session token was issued for (`local:…` for a password account). */
  subject?: string;
  /** When the session token was issued (seconds since 1970), if it says. */
  issuedAt?: number;
}
