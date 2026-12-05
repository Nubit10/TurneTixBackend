import { User } from '../entities/user.entity';

/** La cuenta como se devuelve por la API: sin contraseña ni datos de sesión. */
export function toPublicUser(user: User) {
  return {
    id: user.id,
    fullName: user.fullName,
    username: user.username,
    role: user.role,
    area: user.area,
    isActive: user.isActive,
    sections: user.sections,
    businessId: user.businessId,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
