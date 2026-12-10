/**
 * LA COBERTURA DE UN GRUPO DE TV Y QUIÉN SALE EN ÉL (SPEC-21; monolito:
 * `lib/pantallas/grupos/{reglas,visibilidad,aviso}.ts`). Puro.
 *
 * Un grupo cubre, por servicio: el servicio entero, algunos programas,
 * algunas especialidades y/o la "consulta general" (médicos sin programa NI
 * especialidad vigentes). Un televisor SIN grupo no pasa por aquí: muestra
 * todo.
 */

export interface Coverage {
  serviceId: string;
  all: boolean;
  generalConsultation: boolean;
  programIds: string[];
  specialtyIds: string[];
}

export const MAX_COVERED_SERVICES = 50;
export const MAX_COVERED_ITEMS = 100;
export const GROUP_NAME_MAX = 60;

export const NO_SERVICE = 'Elige al menos un servicio para el grupo.';
export const REPEATED_SERVICE = 'Un servicio aparece dos veces en el grupo.';
export const UNKNOWN_SERVICE =
  'Uno de los servicios elegidos no existe. Recarga la página.';
export const EMPTY_SERVICE =
  'Cada servicio del grupo tiene que cubrir algo: todo, algún programa, alguna especialidad o la consulta general.';
export const unknownItem = (what: 'programas' | 'especialidades') =>
  `Uno de los ${what} elegidos no existe o es de otro servicio. Recarga la página.`;

/** Sin espacios de más. */
export const sanitizeGroupName = (name: string) =>
  name.trim().replace(/\s+/g, ' ');

/** Lo que hace único al nombre: sin mayúsculas ni espacios de más. */
export const groupNameKey = (name: string) =>
  sanitizeGroupName(name).toLowerCase();

export const repeatedGroupName = (name: string) =>
  `Ya existe un grupo de televisores llamado "${sanitizeGroupName(name)}".`;

/** Lo que existe del negocio: servicios, y programas/especialidades → su servicio. */
export interface KnownCatalog {
  services: ReadonlySet<string>;
  programs: ReadonlyMap<string, string>;
  specialties: ReadonlyMap<string, string>;
}

export type CoverageCheck = { coverage: Coverage[] } | { problem: string };

/**
 * La cobertura que se guarda, o por qué no. Con `all` no hace falta nada más
 * (se guarda vacío); sin `all` tiene que cubrir algo. Cada programa y
 * especialidad existe y es del servicio en que se eligió.
 */
export function checkCoverage(
  requested: readonly Coverage[],
  known: KnownCatalog,
): CoverageCheck {
  if (requested.length === 0) return { problem: NO_SERVICE };
  if (new Set(requested.map((c) => c.serviceId)).size !== requested.length)
    return { problem: REPEATED_SERVICE };
  if (requested.some((c) => !known.services.has(c.serviceId)))
    return { problem: UNKNOWN_SERVICE };
  const coverage: Coverage[] = [];
  for (const c of requested) {
    if (c.all) {
      coverage.push({
        serviceId: c.serviceId,
        all: true,
        generalConsultation: false,
        programIds: [],
        specialtyIds: [],
      });
      continue;
    }
    const programIds = [...new Set(c.programIds)];
    const specialtyIds = [...new Set(c.specialtyIds ?? [])];
    if (programIds.some((id) => known.programs.get(id) !== c.serviceId))
      return { problem: unknownItem('programas') };
    if (specialtyIds.some((id) => known.specialties.get(id) !== c.serviceId))
      return { problem: unknownItem('especialidades') };
    if (!programIds.length && !specialtyIds.length && !c.generalConsultation)
      return { problem: EMPTY_SERVICE };
    coverage.push({
      serviceId: c.serviceId,
      all: false,
      generalConsultation: c.generalConsultation,
      programIds,
      specialtyIds,
    });
  }
  return { coverage };
}

// --- Quién sale en un grupo ---

interface CoveredService {
  all: boolean;
  generalConsultation: boolean;
  programs: ReadonlySet<string>;
  specialties: ReadonlySet<string>;
}

/** La cobertura lista para preguntar en O(1): servicio → qué cubre. */
export type PreparedCoverage = ReadonlyMap<string, CoveredService>;

/** Médico → los ids de sus programas y especialidades VIGENTES (SPEC-06). */
export type CurrentByDoctor = ReadonlyMap<
  string,
  { programs: readonly string[]; specialties: readonly string[] }
>;

export function prepareCoverage(
  coverage: readonly Coverage[],
): PreparedCoverage {
  return new Map(
    coverage.map((c) => [
      c.serviceId,
      {
        all: c.all,
        generalConsultation: c.generalConsultation,
        programs: new Set(c.programIds),
        specialties: new Set(c.specialtyIds),
      },
    ]),
  );
}

/**
 * Si ese médico (o nadie: `professionalId` null) sale en el grupo:
 * - el grupo no cubre su servicio: no;
 * - cubre el servicio entero: sí;
 * - tiene algún programa o especialidad vigente cubierto: sí;
 * - sin programa ni especialidad vigentes, o sin médico: según la consulta general.
 */
export function doctorVisible(
  coverage: PreparedCoverage,
  doctor: { serviceId: string; professionalId: string | null },
  current: CurrentByDoctor,
): boolean {
  const service = coverage.get(doctor.serviceId);
  if (!service) return false;
  if (service.all) return true;
  const mine = doctor.professionalId
    ? current.get(doctor.professionalId)
    : undefined;
  if (!mine || (!mine.programs.length && !mine.specialties.length))
    return service.generalConsultation;
  return (
    mine.programs.some((id) => service.programs.has(id)) ||
    mine.specialties.some((id) => service.specialties.has(id))
  );
}

/**
 * Si la casilla sale en el grupo. Sin médico en la casilla (libre), se decide
 * por los médicos que hoy atienden en ese consultorio: sale si alguno sale.
 * Sin ninguno: la regla de la consulta general.
 */
export function slotVisible(
  coverage: PreparedCoverage,
  slot: { officeId: string; serviceId: string; professionalId: string | null },
  current: CurrentByDoctor,
  doctorsByOffice: ReadonlyMap<string, readonly string[]>,
): boolean {
  const doctors = slot.professionalId
    ? [slot.professionalId]
    : (doctorsByOffice.get(slot.officeId) ?? []);
  if (doctors.length === 0)
    return doctorVisible(
      coverage,
      { serviceId: slot.serviceId, professionalId: null },
      current,
    );
  return doctors.some((professionalId) =>
    doctorVisible(
      coverage,
      { serviceId: slot.serviceId, professionalId },
      current,
    ),
  );
}

/** El aviso del panel: los médicos que no salen en ninguno de esos grupos. */
export function uncoveredDoctors<D extends { id: string; serviceId: string }>(
  coverages: ReadonlyArray<readonly Coverage[]>,
  doctors: readonly D[],
  current: CurrentByDoctor,
): D[] {
  const prepared = coverages.map(prepareCoverage);
  return doctors.filter(
    (d) =>
      !prepared.some((c) =>
        doctorVisible(
          c,
          { serviceId: d.serviceId, professionalId: d.id },
          current,
        ),
      ),
  );
}
