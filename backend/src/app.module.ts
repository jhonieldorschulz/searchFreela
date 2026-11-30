import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AlertService } from './alerts/alert.service';
import { CollectService } from './collectors/collect.service';
import { DatabaseService } from './db/database.service';
import { ItemsController } from './items/items.controller';
import { LlmScorerService } from './scoring/llm-scorer.service';

@Module({
  imports: [ScheduleModule.forRoot()],
  controllers: [ItemsController],
  providers: [DatabaseService, LlmScorerService, AlertService, CollectService],
})
export class AppModule {}
