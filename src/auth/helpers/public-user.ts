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
    // SPEC-36: la sala donde opera (admisionista y portero).
    roomId: user.roomId ?? null,
    room: user.room
      ? { id: user.room.id, name: user.room.name, floor: user.room.floor }
      : null,
    businessId: user.businessId,
    // SPEC-56: el dueño de la institución entra a todas sus sedes.
    isOwner: !!user.organizationId,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
