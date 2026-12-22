import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { GetUser } from '../auth/decorators/get-user.decorator';
import { RequireSection } from '../auth/decorators/require-section.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { PaginationDto } from '../common/dtos/pagination.dto';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UsersService } from './users.service';

@ApiTags('Users')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @RequireSection('users')
  findAll(
    @GetUser('businessId') businessId: string,
    @Query() pagination: PaginationDto,
  ) {
    return this.usersService.findAll(businessId, pagination);
  }

  /** SPEC-36: los roles con su nombre y qué hacen (tarjetas de rol). */
  @Get('roles')
  @RequireSection('users')
  roles() {
    return this.usersService.roles();
  }

  @Get(':id')
  @RequireSection('users')
  findOne(
    @GetUser('businessId') businessId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.usersService.findOne(businessId, id);
  }

  @Post()
  @RequireSection('users')
  create(
    @GetUser() actor: AuthenticatedUser,
    @Body() dto: CreateUserDto,
    @Ip() ip: string,
  ) {
    return this.usersService.create(actor, dto, ip || null);
  }

  @Patch(':id')
  @RequireSection('users')
  update(
    @GetUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
    @Ip() ip: string,
  ) {
    return this.usersService.update(actor, id, dto, ip || null);
  }
}
