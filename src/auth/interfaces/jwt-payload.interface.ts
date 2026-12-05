import { UserRole } from './user-role';

export interface JwtPayload {
  /** Id del usuario. */
  id: string;
  businessId: string | null;
  role: UserRole;
  /** Versión de credenciales al emitir el token. */
  cv: number;
  /** Id de la sesión: sobrevive a las renovaciones; lo revoca el logout. */
  sid: string;
  /** Inicio de la sesión (ms). La sesión no pasa de 12 h desde aquí. */
  sst: number;
}
