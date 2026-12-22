import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { IdentityProvidersController } from './identity-providers.controller';
import { IdentityProvidersService } from './identity-providers.service';

/**
 * El panel del proveedor de identidad (SPEC-33). La entidad y el verificador
 * viven en `AuthModule` (los usa el login); este módulo los toma de ahí.
 */
@Module({
  imports: [AuthModule],
  controllers: [IdentityProvidersController],
  providers: [IdentityProvidersService],
})
export class IdentityProvidersModule {}
