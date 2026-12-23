/**
 * QUÉ QUEDA ESCRITO cuando se toca una cuenta. Portado de
 * `lib/usuarios/auditoria.ts` del monolito.
 *
 * Es la única puerta por la que los datos de una cuenta llegan al registro:
 * todo sale de `auditableSnapshot`, que nombra a mano los campos permitidos.
 * La contraseña NO es un campo auditable: de ella solo queda el hecho de que
 * cambió, nunca su valor ni su hash. Funciones puras.
 */
import { User } from '../../auth/entities/user.entity';
import { AuthSource } from '../../auth/interfaces/auth-source';
import { changedFields } from '../../security/helpers/changed-fields';
import {
  EVENTS,
  SecurityEventNote,
} from '../../security/interfaces/security-events';

type Account = Pick<
  User,
  | 'id'
  | 'fullName'
  | 'username'
  | 'role'
  | 'area'
  | 'isActive'
  | 'sections'
  | 'roomId'
> &
  // SPEC-33: sin valor = LOCAL.
  Partial<Pick<User, 'authSource' | 'externalUsername'>> & {
    /** SPEC-41: los consultorios a los que envía. */
    referralOfficeIds?: string[];
    /** SPEC-47: las admisiones de un portero y la ventanilla de una admisionista. */
    admissionRoomIds?: string[];
    deskId?: string | null;
  };

export function auditableSnapshot(account: Account) {
  return {
    fullName: account.fullName,
    username: account.username,
    role: account.role,
    area: account.area,
    isActive: account.isActive,
    // null = "las de su rol"; se escribe tal cual.
    sections: account.sections ?? null,
    // SPEC-36: la sala donde opera.
    roomId: account.roomId ?? null,
    // SPEC-33: dónde valida la contraseña.
    authSource: account.authSource ?? AuthSource.LOCAL,
    externalUsername: account.externalUsername ?? null,
    // SPEC-41: a qué consultorios puede enviar personas.
    referralOfficeIds: [...(account.referralOfficeIds ?? [])].sort(),
    // SPEC-47: a qué admisiones manda el portero y dónde atiende la admisionista.
    admissionRoomIds: [...(account.admissionRoomIds ?? [])].sort(),
    deskId: account.deskId ?? null,
  };
}

/** Con qué rol y secciones NACE la cuenta: lo que hace falta para revisar si se dio de más. */
export function creationNote(account: Account): SecurityEventNote {
  return {
    type: EVENTS.USUARIO_CREADO,
    success: true,
    identifier: account.username,
    detail: { targetId: account.id, ...auditableSnapshot(account) },
  };
}

export function rejectedCreationNote(
  username: string,
  role: string,
  reason: string,
): SecurityEventNote {
  return {
    type: EVENTS.USUARIO_CREADO,
    success: false,
    identifier: username,
    detail: { motivo: reason, role },
  };
}

/**
 * Los apuntes de una edición. Son varios porque se buscan por separado:
 * "quién modificó", "quién renombró" y "a quién le cambiaron la contraseña".
 */
export function editNotes(
  before: Account,
  after: Account,
  passwordChanged: boolean,
): SecurityEventNote[] {
  const targetId = after.id;
  const notes: SecurityEventNote[] = [
    {
      type: EVENTS.USUARIO_ACTUALIZADO,
      success: true,
      identifier: after.username,
      detail: {
        targetId,
        changes: changedFields(
          auditableSnapshot(before),
          auditableSnapshot(after),
        ),
        ...(passwordChanged ? { passwordChanged: true } : {}),
      },
    },
  ];

  if (before.username !== after.username) {
    notes.push({
      type: EVENTS.USUARIO_RENOMBRADO,
      success: true,
      identifier: after.username,
      // El anterior y el nuevo juntos: permite atribuir los eventos viejos.
      detail: {
        targetId,
        username: { before: before.username, after: after.username },
      },
    });
  }

  if (passwordChanged) {
    notes.push({
      type: EVENTS.USUARIO_CONTRASENA_CAMBIADA,
      success: true,
      identifier: after.username,
      detail: { targetId, from: 'administracion de usuarios' },
    });
  }
  return notes;
}

export function rejectedEditNote(
  account: Account,
  reason: string,
): SecurityEventNote {
  return {
    type: EVENTS.USUARIO_ACTUALIZADO,
    success: false,
    identifier: account.username,
    detail: { targetId: account.id, motivo: reason },
  };
}

export function rejectedRenameNote(
  account: Account,
  requested: string,
  reason: string,
): SecurityEventNote {
  return {
    type: EVENTS.USUARIO_RENOMBRADO,
    success: false,
    identifier: account.username,
    detail: {
      targetId: account.id,
      username: { before: account.username, after: requested },
      motivo: reason,
    },
  };
}

/** El cambio de contraseña que hace uno mismo sobre su cuenta. */
export function ownPasswordNote(
  account: Pick<User, 'id' | 'username'>,
  success: boolean,
  reason?: string,
): SecurityEventNote {
  return {
    type: EVENTS.USUARIO_CONTRASENA_CAMBIADA,
    success,
    identifier: account.username,
    detail: {
      targetId: account.id,
      from: 'mi cuenta',
      ...(reason ? { motivo: reason } : {}),
    },
  };
}
