/**
 * De las filas de la base a la cobertura (SPEC-21; monolito: `filas.ts`).
 * Puro: cada programa y especialidad va con el servicio al que pertenece.
 */
import type { Coverage } from './coverage';

export interface GroupRows {
  services?: Array<{
    serviceId: string;
    all: boolean;
    generalConsultation: boolean;
  }>;
  programs?: Array<{ programId: string; program?: { serviceId: string } }>;
  specialties?: Array<{
    specialtyId: string;
    specialty?: { serviceId: string };
  }>;
}

export function coverageOf(group: GroupRows): Coverage[] {
  return (group.services ?? [])
    .map((s) => ({
      serviceId: s.serviceId,
      all: s.all,
      generalConsultation: s.generalConsultation,
      programIds: (group.programs ?? [])
        .filter((p) => p.program?.serviceId === s.serviceId)
        .map((p) => p.programId)
        .sort(),
      specialtyIds: (group.specialties ?? [])
        .filter((e) => e.specialty?.serviceId === s.serviceId)
        .map((e) => e.specialtyId)
        .sort(),
    }))
    .sort((a, b) => a.serviceId.localeCompare(b.serviceId));
}
