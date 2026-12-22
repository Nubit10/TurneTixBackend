/**
 * Los programas y especialidades VIGENTES de cada médico (SPEC-06: activos y
 * de su servicio), para rotular la columna Servicio del televisor. Puro.
 */
import { currentFor } from '../../common/helpers/catalog-name';

/** Médico → los ids de sus programas y especialidades VIGENTES (SPEC-06). */
export type CurrentByDoctor = ReadonlyMap<
  string,
  { programs: readonly string[]; specialties: readonly string[] }
>;

export interface CatalogItem {
  id: string;
  name: string;
  isActive: boolean;
  serviceId: string;
}

export function currentByDoctor(
  rows: Array<{
    doctor?: { id: string; serviceId: string };
    item?: CatalogItem;
  }>,
): Map<string, CatalogItem[]> {
  const result = new Map<string, CatalogItem[]>();
  for (const { doctor, item } of rows) {
    if (!doctor || !item || currentFor(doctor.serviceId, [item]).length === 0)
      continue;
    result.set(doctor.id, [...(result.get(doctor.id) ?? []), item]);
  }
  return result;
}

/** Médico → ids de sus programas y especialidades vigentes. */
export function currentIds(
  programs: ReadonlyMap<string, CatalogItem[]>,
  specialties: ReadonlyMap<string, CatalogItem[]>,
): CurrentByDoctor {
  const doctors = new Set([...programs.keys(), ...specialties.keys()]);
  return new Map(
    [...doctors].map((id) => [
      id,
      {
        programs: (programs.get(id) ?? []).map((i) => i.id),
        specialties: (specialties.get(id) ?? []).map((i) => i.id),
      },
    ]),
  );
}

/** El rótulo solo si tiene UNO (como la cartelera, SPEC-19). */
export const onlyOneName = (byDoctor: ReadonlyMap<string, CatalogItem[]>) =>
  new Map(
    [...byDoctor].flatMap(([id, items]) =>
      items.length === 1 ? [[id, items[0].name] as const] : [],
    ),
  );
