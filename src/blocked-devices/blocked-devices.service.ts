import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { DeviceTrackerService } from './device-tracker.service';
import type { AttemptRow, HistoryRow } from './helpers/block-history';
import { BLOCK_ID_SHAPE, type DeviceBlock } from './helpers/device-blocks';

export const DEFAULT_HOURS = 72;
export const DEFAULT_LIMIT = 100;

const iso = (ms: number) => new Date(ms).toISOString();
const noteOf = (note: { at: number } | null) =>
  note ? { ...note, at: iso(note.at) } : null;

/** Un bloqueo como lo ve el panel: sin el equipo, su código ni el negocio. */
function toBlock({ businessId, trace, from, until, ...rest }: DeviceBlock) {
  void businessId;
  const { device, network, location } = trace;
  return {
    ...rest,
    device,
    network,
    location,
    from: iso(from),
    until: iso(until),
  };
}

function toHistoryRow(row: HistoryRow) {
  return {
    ...toBlock(row),
    unlock: noteOf(row.unlock),
    enteredAfter: noteOf(row.enteredAfter),
    timesBlocked: row.timesBlocked,
  };
}

function toAttemptRow(row: AttemptRow) {
  return {
    ...row,
    firstAttempt: iso(row.firstAttempt),
    lastAttempt: iso(row.lastAttempt),
    unlock: noteOf(row.unlock),
    enteredAfter: noteOf(row.enteredAfter),
  };
}

/** El panel "Equipos bloqueados" (SPEC-17): solo el negocio del token. */
@Injectable()
export class BlockedDevicesService {
  constructor(private readonly tracker: DeviceTrackerService) {}

  active(user: AuthenticatedUser) {
    return { blocks: this.tracker.active(user.businessId!).map(toBlock) };
  }

  history(user: AuthenticatedUser, hours?: number, limit?: number) {
    const window = hours ?? DEFAULT_HOURS;
    const { history, attempts } = this.tracker.recent(
      user.businessId!,
      window,
      limit ?? DEFAULT_LIMIT,
    );
    return {
      history: history.map(toHistoryRow),
      attempts: attempts.map(toAttemptRow),
      hours: window,
    };
  }

  async unlock(user: AuthenticatedUser, id: string, ip: string | null) {
    if (!BLOCK_ID_SHAPE.test(id))
      throw new BadRequestException('El aviso de bloqueo no es válido.');
    const done = await this.tracker.unlock(user.businessId!, id, {
      userId: user.id,
      userName: user.fullName ?? null,
      username: user.username ?? null,
      ip,
    });
    if (!done)
      throw new NotFoundException(
        'Ese bloqueo ya no existe: el equipo ya puede intentarlo.',
      );
    return { unlocked: true };
  }
}
