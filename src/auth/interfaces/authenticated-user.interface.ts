import { User } from '../entities/user.entity';

/** Lo que la estrategia JWT deja en `req.user`: la cuenta y su sesión. */
export interface AuthenticatedUser extends User {
  sessionId: string;
  sessionStartedAt: number;
}
