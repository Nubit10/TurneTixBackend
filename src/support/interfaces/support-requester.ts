/** Quién abre un ticket: una cuenta del personal o un médico que entró con su PIN. */
export interface SupportRequester {
  businessId: string;
  userId: string | null;
  professionalId: string | null;
  name: string;
  role: SupportRole;
}

export type SupportRole = 'ADMIN' | 'ADMISSIONS' | 'PORTER' | 'DOCTOR';

/** Como se lee en el aviso del celular. */
export const SUPPORT_ROLE_LABEL: Record<SupportRole, string> = {
  ADMIN: 'Administrador',
  ADMISSIONS: 'Admisionista',
  PORTER: 'Portero',
  DOCTOR: 'Médico',
};
