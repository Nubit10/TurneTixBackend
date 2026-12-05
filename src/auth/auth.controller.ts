import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { Auth } from './decorators/auth.decorator';
import { GetUser } from './decorators/get-user.decorator';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';
import type { AuthenticatedUser } from './interfaces/authenticated-user.interface';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() loginDto: LoginDto, @Ip() ip: string) {
    return this.authService.login(loginDto, ip || null);
  }

  @Post('logout')
  @Auth()
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@GetUser() user: AuthenticatedUser) {
    await this.authService.logout(user);
  }

  @Get('check-status')
  @Auth()
  checkAuthStatus(@GetUser() user: AuthenticatedUser) {
    return this.authService.checkAuthStatus(user);
  }

  @Get('sections')
  @Auth()
  getSections() {
    return this.authService.getSections();
  }

  @Patch('password')
  @Auth()
  @HttpCode(HttpStatus.NO_CONTENT)
  async changePassword(
    @GetUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Ip() ip: string,
  ) {
    await this.authService.changePassword(user, dto, ip || null);
  }
}
