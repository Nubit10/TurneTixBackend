import {
  createParamDecorator,
  ExecutionContext,
  InternalServerErrorException,
} from '@nestjs/common';
import type { RequestWithDoctor } from '../guards/doctor-session.guard';

/** El médico de la sesión (requiere `DoctorSessionGuard`). */
export const GetDoctor = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => {
    const { doctor } = context.switchToHttp().getRequest<RequestWithDoctor>();
    if (!doctor)
      throw new InternalServerErrorException(
        'La ruta del consultorio no tiene DoctorSessionGuard.',
      );
    return doctor;
  },
);
