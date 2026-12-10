import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { BoardModule } from '../board/board.module';
import { ScreenGroupsModule } from '../screen-groups/screen-groups.module';
import { ScreenPin } from './entities/screen-pin.entity';
import { Screen } from './entities/screen.entity';
import { ScreenBoardController } from './screen-board.controller';
import { ScreenLinkController } from './screen-link.controller';
import { ScreenLinkService } from './screen-link.service';
import { ScreensController } from './screens.controller';
import { ScreensService } from './screens.service';

/** Televisores (SPEC-20) y su grupo de TV (SPEC-21). */
@Module({
  controllers: [ScreensController, ScreenLinkController, ScreenBoardController],
  providers: [ScreensService, ScreenLinkService],
  imports: [
    TypeOrmModule.forFeature([Screen, ScreenPin]),
    AuthModule,
    BoardModule,
    ScreenGroupsModule,
  ],
  exports: [TypeOrmModule, ScreensService],
})
export class ScreensModule {}
