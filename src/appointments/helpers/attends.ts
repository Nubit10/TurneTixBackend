/**
 * Cuándo un médico ATIENDE (`profesional-atiende.ts`): activo, con servicio
 * activo y, si tiene consultorio, uno activo de un servicio activo (o sin
 * servicio). Una sola regla para agendar, mover, listar y admisionar.
 */
export interface CatalogPiece {
  name: string;
  isActive: boolean;
}

export interface OfficePiece extends CatalogPiece {
  /** El servicio dueño del consultorio; `null` = ventanilla suelta. */
  service: CatalogPiece | null;
}

export interface ProfessionalInPlace {
  professional: CatalogPiece;
  /** `null` si el servicio no existe: ante la duda, no atiende. */
  service: CatalogPiece | null;
  /** `null` si no tiene consultorio, que no lo impide. */
  office: OfficePiece | null;
}

/**
 * Quién lee el motivo: quien agenda, admisiones con el paciente delante, o el
 * propio médico al entrar con su PIN (SPEC-14).
 */
export type AttendUse = 'book' | 'admit' | 'attend';

const ENDING: Record<AttendUse, string> = {
  book: '.',
  admit: '; esta cita no se puede admisionar.',
  attend: '. Habla con el administrador.',
};

function cause({
  professional,
  service,
  office,
}: ProfessionalInPlace): string | null {
  if (!professional.isActive) return 'El profesional está inactivo';
  if (!service) return 'El servicio no existe';
  if (!service.isActive) return `El servicio ${service.name} está desactivado`;
  if (!office) return null;
  if (!office.isActive) return `El consultorio ${office.name} está desactivado`;
  if (office.service && !office.service.isActive)
    return `El consultorio ${office.name} es de un servicio desactivado`;
  return null;
}

/**
 * Un consultorio destino de una mudanza tiene que estar en uso: él y su
 * servicio activos (`motivoDeConsultorioFueraDeUso`).
 */
export function whyOfficeOutOfUse(office: {
  name: string;
  isActive: boolean;
  service?: CatalogPiece | null;
}): string | null {
  if (!office.isActive)
    return `El consultorio ${office.name} está desactivado.`;
  if (office.service && !office.service.isActive)
    return `El consultorio ${office.name} es de un servicio desactivado.`;
  return null;
}

/** Por qué no atiende, para quien lo lee; `null` si atiende. */
export function whyNotAttending(
  place: ProfessionalInPlace,
  use: AttendUse = 'book',
): string | null {
  const found = cause(place);
  if (!found) return null;
  // Al médico se le habla de lo suyo: "Tu consultorio…".
  const text = use === 'attend' ? found.replace(/^El /, 'Tu ') : found;
  return `${text}${ENDING[use]}`;
}
