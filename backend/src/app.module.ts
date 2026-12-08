import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AgentsController } from './agents/agents.controller';
import { AgentsService } from './agents/agents.service';
import { AttackQueueService } from './agents/attack-queue.service';
import { CopilotService } from './agents/copilot.service';
import { GraphController } from './graph/graph.controller';
import { KnowledgeGraphService } from './graph/knowledge-graph.service';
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
  controllers: [ItemsController, AgentsController, PortfolioController, GraphController],
  providers: [
    DatabaseService, WorkRepo, ProfileService, KnowledgeGraphService, LlmScorerService, AgentsService, AttackQueueService, CopilotService, AlertService, CollectService,
    // fábrica: o provedor (OpenRouter, Ollama, Anthropic…) é escolhido pelo .env
    { provide: LlmService, useFactory: (repo: WorkRepo) => new LlmService(repo), inject: [WorkRepo] },
  ],
})
export class AppModule {}
