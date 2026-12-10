import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  UseInterceptors,
} from '@nestjs/common';
import { tap } from 'rxjs';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { RealtimeService } from '../realtime.service';

/** Tras responder bien, avisa `settings.changed` al negocio de quien lo hizo. */
@Injectable()
export class SettingsChangedInterceptor implements NestInterceptor {
  constructor(private readonly realtime: RealtimeService) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const user = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser }>().user;
    return next.handle().pipe(
      tap(() => {
        if (user?.businessId)
          this.realtime.publish(user.businessId, { type: 'settings.changed' });
      }),
    );
  }
}

/**
 * Rutas que cambian catálogos o ajustes (SPEC-18): las pantallas vuelven a
 * pedir su estado. Solo si la acción salió bien; un error no avisa.
 */
export const AnnounceSettingsChanged = () =>
  UseInterceptors(SettingsChangedInterceptor);
