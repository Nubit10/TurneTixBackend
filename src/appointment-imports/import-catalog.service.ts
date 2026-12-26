import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { whyOfficeOutOfUse } from '../appointments/helpers/attends';
import { todayIn } from '../appointments/helpers/local-time';
import { Business } from '../businesses/entities/business.entity';
import { isUniqueViolation } from '../common/helpers/is-unique-violation';
import { normalizedName } from '../common/helpers/normalized-name';
import { OfficeAlias } from '../offices/entities/office-alias.entity';
import { Office } from '../offices/entities/office.entity';
import { effectiveNumber } from '../offices/helpers/office-number';
import { Professional } from '../professionals/entities/professional.entity';
import { Shift } from '../professionals/interfaces/shift';
import { onlyRoomId } from '../rooms/helpers/only-room';
import { Service } from '../services/entities/service.entity';
import { QueueMode } from '../services/interfaces/queue-mode';
import { TicketsService } from '../tickets/tickets.service';
import { FixedOfficeKept, ReportAndManual } from './helpers/import-result';
import {
  decideService,
  freeName,
  manualOfficeNamed,
  ManualProfessional,
  matchOnLoad,
} from './helpers/report-catalog';
import {
  DerivedService,
  ReportRow,
  SERVICE_OUTPATIENT,
} from './helpers/report-row';

/** Lo que el reporte trae, ya con su id del catálogo del negocio. */
export interface ImportCatalog {
  /** Clave del reporte → id. */
  services: Map<string, string>;
  /** Id del médico → el servicio de su ficha (SPEC-49, regla 11). */
  serviceOfProfessional: Map<string, string>;
  /** SPEC-49, regla 12: sin consultorio no pueden llamar. */
  toConfigure: { id: string; name: string }[];
  /** SPEC-62: los que creó sin sala de espera, porque hay varias o ninguna. */
  withoutRoom: string[];
  offices: Map<string, string>;
  professionals: Map<string, string>;
  created: {
    services: string[];
    offices: string[];
    professionals: string[];
    aliases: string[];
  };
  joined: ReportAndManual[];
  similar: ReportAndManual[];
  fixedOfficeKept: FixedOfficeKept[];
  notMoved: string[];
}

/** El creado a mano puede estar escrito como en el archivo o con los nombres primero. */
function matchEitherOrder(
  doctor: { name: string; written: string },
  manuals: readonly ManualProfessional[],
) {
  const match = matchOnLoad(doctor.name, manuals);
  if (match?.type === 'equal' || doctor.written === doctor.name) return match;
  const asWritten = matchOnLoad(doctor.written, manuals);
  return asWritten?.type === 'equal' ? asWritten : (match ?? asWritten);
}

/** Mismo servicio y mismo número = la misma puerta (`claveDeConsultorioFisico`). */
function physicalKey(office: {
  name: string;
  serviceId: string | null;
  number?: number | null;
}): string | null {
  const number = effectiveNumber(office);
  if (!office.serviceId || number === null) return null;
  return `${office.serviceId}|${number}`;
}

/**
 * El catálogo SALE DEL REPORTE (SPEC-10, reglas 10 a 14): servicios,
 * consultorios y médicos que el archivo nombra y el negocio todavía no tiene.
 * Va fuera de la transacción de las citas, como en el monolito: cada alta es
 * idempotente (por su clave) y tolera la carrera de otra carga a la vez.
 */
@Injectable()
export class ImportCatalogService {
  constructor(
    @InjectRepository(Service)
    private readonly serviceRepository: Repository<Service>,
    @InjectRepository(Office)
    private readonly officeRepository: Repository<Office>,
    @InjectRepository(OfficeAlias)
    private readonly aliasRepository: Repository<OfficeAlias>,
    @InjectRepository(Professional)
    private readonly professionalRepository: Repository<Professional>,
    private readonly tickets: TicketsService,
  ) {}

  /**
   * `ownCatalog`: el archivo trae servicio y consultorio (Salud Plus). Los
   * demás formatos no los usan: manda la ficha del médico (SPEC-49, regla 9).
   */
  async ensure(
    businessId: string,
    rows: ReportRow[],
    ownCatalog = true,
  ): Promise<ImportCatalog> {
    const catalog: ImportCatalog = {
      services: new Map(),
      serviceOfProfessional: new Map(),
      toConfigure: [],
      withoutRoom: [],
      offices: new Map(),
      professionals: new Map(),
      created: { services: [], offices: [], professionals: [], aliases: [] },
      joined: [],
      similar: [],
      fixedOfficeKept: [],
      notMoved: [],
    };
    if (ownCatalog) {
      await this.ensureServices(businessId, rows, catalog);
      await this.ensureOffices(businessId, rows, catalog);
    }
    await this.ensureProfessionals(businessId, rows, catalog);
    if (!ownCatalog) await this.readRecords(businessId, catalog);
    return catalog;
  }

  /** El servicio de cada médico del archivo y a quién le falta consultorio. */
  private async readRecords(businessId: string, catalog: ImportCatalog) {
    const doctors = await this.professionalRepository.find({
      where: { businessId, id: In([...catalog.professionals.values()]) },
      select: {
        id: true,
        name: true,
        serviceId: true,
        officeId: true,
        isActive: true,
      },
      order: { name: 'ASC' },
    });
    for (const d of doctors) {
      catalog.serviceOfProfessional.set(d.id, d.serviceId);
      if (d.isActive && !d.officeId)
        catalog.toConfigure.push({ id: d.id, name: d.name });
    }
  }

  /**
   * SPEC-49, regla 10: con qué servicio nace un médico cuyo archivo no lo
   * dice. El único por profesional que haya activo; si no, consulta externa.
   */
  private async startingService(
    businessId: string,
    catalog: ImportCatalog,
  ): Promise<string> {
    const active = await this.serviceRepository.find({
      where: {
        businessId,
        isActive: true,
        queueMode: QueueMode.BY_PROFESSIONAL,
      },
      select: { id: true },
      take: 2,
    });
    if (active.length === 1) return active[0].id;
    await this.ensureService(businessId, SERVICE_OUTPATIENT, catalog);
    return catalog.services.get(SERVICE_OUTPATIENT.key)!;
  }

  // --- Servicios ---

  private async ensureServices(
    businessId: string,
    rows: ReportRow[],
    catalog: ImportCatalog,
  ) {
    const ofFile = new Map(
      rows.flatMap((r) => (r.service ? [[r.service.key, r.service]] : [])),
    );
    for (const service of ofFile.values())
      await this.ensureService(businessId, service, catalog);
  }

  private async ensureService(
    businessId: string,
    service: DerivedService,
    catalog: ImportCatalog,
  ) {
    let resolved: { id: string; createdAs: string | null };
    try {
      resolved = await this.resolveService(businessId, service);
    } catch (error) {
      // Otra carga se adelantó: la segunda vuelta encuentra lo que dejó hecho.
      if (!isUniqueViolation(error)) throw error;
      resolved = await this.resolveService(businessId, service);
    }
    catalog.services.set(service.key, resolved.id);
    if (resolved.createdAs) catalog.created.services.push(resolved.createdAs);
  }

  private async resolveService(businessId: string, service: DerivedService) {
    const existing = await this.serviceRepository.find({
      where: { businessId },
      select: {
        id: true,
        name: true,
        isActive: true,
        externalKey: true,
      },
      order: { id: 'ASC' },
    });
    const decision = decideService(service, existing);
    if (decision.action === 'create') {
      const taken = new Set(existing.map((s) => normalizedName(s.name)));
      const name = freeName(service.name, (n) => taken.has(normalizedName(n)));
      const created = await this.serviceRepository.save(
        this.serviceRepository.create({
          businessId,
          name,
          externalKey: service.key,
          queueMode: QueueMode.BY_PROFESSIONAL,
          isActive: true,
        }),
      );
      return { id: created.id, createdAs: name };
    }
    if (decision.action === 'adopt')
      // Solo si sigue sin clave: si otra carga se la puso, es la misma.
      await this.serviceRepository.update(
        { id: decision.id, businessId, externalKey: IsNull() },
        { externalKey: service.key },
      );
    return { id: decision.id, createdAs: null };
  }

  // --- Consultorios ---

  private async ensureOffices(
    businessId: string,
    rows: ReportRow[],
    catalog: ImportCatalog,
  ) {
    // Con el servicio de la PRIMERA cita que lo nombra.
    const ofFile = new Map<string, { name: string; serviceId: string }>();
    for (const row of rows) {
      if (!row.office || !row.service || ofFile.has(row.office.key)) continue;
      ofFile.set(row.office.key, {
        name: row.office.name,
        serviceId: catalog.services.get(row.service.key)!,
      });
    }
    for (const [key, data] of ofFile) {
      const known = await this.knownOffice(businessId, key, data, catalog);
      if (known) {
        catalog.offices.set(key, known);
        continue;
      }
      try {
        const created = await this.createOffice(businessId, key, data);
        catalog.offices.set(key, created.id);
        catalog.created.offices.push(data.name);
        if (!created.roomId) catalog.withoutRoom.push(created.name);
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        const raced = await this.knownOffice(businessId, key, data, catalog);
        if (!raced) throw error;
        catalog.offices.set(key, raced);
      }
    }
  }

  /**
   * Alias → clave → el creado a mano con el mismo nombre (SPEC-43) → el mismo
   * consultorio físico (y entonces la forma nueva queda como alias). El alias va primero: un repetido ya unificado sigue en
   * la base con su clave, y sin esto sus citas volverían a la puerta apagada.
   */
  private async knownOffice(
    businessId: string,
    key: string,
    data: { name: string; serviceId: string },
    catalog: ImportCatalog,
  ): Promise<string | null> {
    const alias = await this.aliasRepository.findOneBy({
      businessId,
      externalKey: key,
    });
    if (alias) return alias.officeId;
    const byKey = await this.officeRepository.findOneBy({
      businessId,
      externalKey: key,
    });
    if (byKey) return byKey.id;
    const manual = await this.manualOffice(businessId, key);
    // Uno desactivado no le gana a otro activo con el mismo número.
    const same = manual?.isActive
      ? manual.id
      : ((await this.samePhysicalOffice(businessId, data)) ?? manual?.id);
    if (!same) return null;
    // Dos cargas a la vez pueden guardar la misma forma: la segunda no falla.
    const saved = await this.aliasRepository
      .createQueryBuilder()
      .insert()
      .into(OfficeAlias)
      .values({ businessId, externalKey: key, officeId: same })
      .orIgnore()
      .returning('id')
      .updateEntity(false)
      .execute();
    if ((saved.raw as unknown[]).length > 0) catalog.created.aliases.push(key);
    return same;
  }

  /** Aunque su servicio o su número no sean los del reporte: el nombre es único. */
  private async manualOffice(businessId: string, key: string) {
    const offices = await this.officeRepository.find({
      where: { businessId, externalKey: IsNull() },
      relations: { service: true },
      order: { name: 'ASC' },
    });
    return manualOfficeNamed(key, offices);
  }

  /**
   * El activo primero. Si solo existe DESACTIVADO, es ese y no uno nuevo (sus
   * citas quedan ocultas hasta que lo activen), salvo el repetido ya
   * unificado, cuya clave es alias de otro.
   */
  private async samePhysicalOffice(
    businessId: string,
    data: { name: string; serviceId: string },
  ): Promise<string | null> {
    const wanted = physicalKey(data);
    if (!wanted) return null;
    const candidates = (
      await this.officeRepository.find({
        where: { businessId, serviceId: data.serviceId },
        order: { name: 'ASC' },
      })
    ).filter((o) => physicalKey(o) === wanted);
    const active = candidates.find((o) => o.isActive);
    if (active) return active.id;
    const keys = candidates.flatMap((o) =>
      o.externalKey ? [o.externalKey] : [],
    );
    const aliases = keys.length
      ? await this.aliasRepository.find({ where: { businessId } })
      : [];
    const target = new Map(aliases.map((a) => [a.externalKey, a.officeId]));
    const unified = (o: Office) => {
      const to = o.externalKey ? target.get(o.externalKey) : undefined;
      return to !== undefined && to !== o.id;
    };
    return candidates.find((o) => !unified(o))?.id ?? null;
  }

  private async createOffice(
    businessId: string,
    key: string,
    data: { name: string; serviceId: string },
  ): Promise<Office> {
    const taken = await this.takenNames(this.officeRepository, businessId);
    return this.officeRepository.save(
      this.officeRepository.create({
        businessId,
        name: freeName(data.name, (n) => taken.has(normalizedName(n))),
        externalKey: key,
        serviceId: data.serviceId,
        isActive: true,
        roomId: await onlyRoomId(this.officeRepository.manager, businessId),
      }),
    );
  }

  // --- Médicos ---

  private async ensureProfessionals(
    businessId: string,
    rows: ReportRow[],
    catalog: ImportCatalog,
  ) {
    const ofFile = new Map<
      string,
      {
        name: string;
        written: string;
        serviceId: string | null;
        officeId: string | null;
      }
    >();
    for (const row of rows) {
      if (ofFile.has(row.professional.key)) continue;
      ofFile.set(row.professional.key, {
        name: row.professional.name,
        written: row.professional.written,
        serviceId: row.service ? catalog.services.get(row.service.key)! : null,
        officeId: row.office
          ? (catalog.offices.get(row.office.key) ?? null)
          : null,
      });
    }

    // Los creados a mano (sin clave del reporte): una vez, solo si hace falta.
    let manuals: ManualProfessional[] | null = null;
    for (const [key, data] of ofFile) {
      let existing = await this.professionalRepository.findOneBy({
        businessId,
        externalKey: key,
      });
      if (!existing) {
        manuals ??= await this.professionalRepository.find({
          where: { businessId, externalKey: IsNull() },
          select: { id: true, name: true, isActive: true },
        });
        const match = matchEitherOrder(data, manuals);
        if (match?.type === 'equal') {
          const manual = match.professional;
          existing = await this.joinManual(businessId, manual.id, key);
          manuals = manuals.filter((m) => m.id !== manual.id);
          if (existing?.id === manual.id)
            catalog.joined.push({ report: data.name, manual: manual.name });
        } else if (match?.type === 'similar') {
          catalog.similar.push(
            match.inactive
              ? {
                  report: data.name,
                  manual: match.professional.name,
                  manualInactive: true,
                }
              : { report: data.name, manual: match.professional.name },
          );
        }
      }
      if (existing) {
        catalog.professionals.set(key, existing.id);
        await this.followReportOffice(
          businessId,
          existing,
          data.officeId,
          catalog,
        );
        continue;
      }
      const created = await this.createProfessional(businessId, key, {
        ...data,
        serviceId:
          data.serviceId ?? (await this.startingService(businessId, catalog)),
      });
      catalog.professionals.set(key, created.professional.id);
      if (created.isNew) catalog.created.professionals.push(data.name);
    }
  }

  /** El manual gana la clave y conserva lo suyo. Condicionado: nunca tumba la carga. */
  private async joinManual(
    businessId: string,
    manualId: string,
    key: string,
  ): Promise<Professional | null> {
    try {
      await this.professionalRepository.update(
        { id: manualId, businessId, externalKey: IsNull() },
        { externalKey: key },
      );
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
    return this.professionalRepository.findOneBy({
      businessId,
      externalKey: key,
    });
  }

  /**
   * El consultorio habitual sigue al reporte (regla 14), salvo consultorio
   * fijo, o destino fuera de uso con pacientes en sala. Una fila sin
   * consultorio no le quita el suyo. El servicio no se le cambia.
   */
  private async followReportOffice(
    businessId: string,
    professional: Professional,
    officeId: string | null,
    catalog: ImportCatalog,
  ) {
    if (!officeId || professional.officeId === officeId) return;
    if (professional.fixedOffice) {
      catalog.fixedOfficeKept.push({
        professional: professional.name,
        reported: await this.officeName(businessId, officeId),
        fixed: await this.officeName(businessId, professional.officeId),
      });
      return;
    }
    const target = await this.officeRepository.findOne({
      where: { id: officeId, businessId },
      relations: { service: true },
    });
    const outOfUse = target !== null && whyOfficeOutOfUse(target) !== null;
    if (
      outOfUse &&
      (await this.patientsInRoomToday(businessId, professional.id)) > 0
    ) {
      catalog.notMoved.push(professional.name);
      return;
    }
    await this.professionalRepository.update(
      { id: professional.id, businessId },
      { officeId },
    );
  }

  /** Turnos de hoy del médico que siguen en la sala (SPEC-13). */
  private async patientsInRoomToday(
    businessId: string,
    professionalId: string,
  ): Promise<number> {
    const { timeZone } =
      await this.professionalRepository.manager.findOneOrFail(Business, {
        where: { id: businessId },
        select: { id: true, timeZone: true },
      });
    return this.tickets.patientsInRoom(
      businessId,
      professionalId,
      todayIn(timeZone),
    );
  }

  private async createProfessional(
    businessId: string,
    key: string,
    data: { name: string; serviceId: string; officeId: string | null },
  ): Promise<{ professional: Professional; isNew: boolean }> {
    const taken = await this.takenNames(
      this.professionalRepository,
      businessId,
    );
    try {
      const professional = await this.professionalRepository.save(
        this.professionalRepository.create({
          businessId,
          name: freeName(data.name, (n) => taken.has(normalizedName(n))),
          externalKey: key,
          serviceId: data.serviceId,
          // Provisional: la jornada habitual se corrige al terminar la carga.
          shift: Shift.FULL_DAY,
          officeId: data.officeId,
          isActive: true,
        }),
      );
      return { professional, isNew: true };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const raced = await this.professionalRepository.findOneBy({
        businessId,
        externalKey: key,
      });
      if (!raced) throw error;
      return { professional: raced, isNew: false };
    }
  }

  private async takenNames(
    repository: Repository<Office> | Repository<Professional>,
    businessId: string,
  ): Promise<Set<string>> {
    const rows = await (repository as Repository<Office>).find({
      where: { businessId },
      select: { nameKey: true },
    });
    return new Set(rows.map((r) => r.nameKey));
  }

  private async officeName(
    businessId: string,
    id: string | null,
  ): Promise<string> {
    if (!id) return 'sin consultorio';
    const office = await this.officeRepository.findOne({
      where: { id, businessId },
      select: { id: true, name: true },
    });
    return office?.name ?? 'sin consultorio';
  }
}
