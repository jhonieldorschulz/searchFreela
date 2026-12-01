import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AgentsController } from './agents/agents.controller';
import { AgentsService } from './agents/agents.service';
import { LlmService } from './llm/llm.service';
import { PortfolioController } from './agents/portfolio.controller';
import { AlertService } from './alerts/alert.service';
import { CollectService } from './collectors/collect.service';
import { DatabaseService } from './db/database.service';
import { WorkRepo } from './db/work.repo';
import { ItemsController } from './items/items.controller';
import { LlmScorerService } from './scoring/llm-scorer.service';
import { ProfileService } from './scoring/profile.service';

@Module({
  imports: [ScheduleModule.forRoot()],
  controllers: [ItemsController, AgentsController, PortfolioController],
  providers: [
    DatabaseService, WorkRepo, ProfileService, LlmScorerService, AgentsService, AlertService, CollectService,
    // fábrica: o provedor (OpenRouter, Ollama, Anthropic…) é escolhido pelo .env
    { provide: LlmService, useFactory: (repo: WorkRepo) => new LlmService(repo), inject: [WorkRepo] },
  ],
})
export class AppModule {}
