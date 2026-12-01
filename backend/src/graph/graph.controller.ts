import { Controller, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ok } from '../common/types';
import { DatabaseService } from '../db/database.service';
import { WorkRepo } from '../db/work.repo';
import { KnowledgeGraphService } from './knowledge-graph.service';

/** Grafo de conhecimento: terreno, nichos, recorte para desenho e contexto de um job. */
@Controller('api/graph')
export class GraphController {
  constructor(
    private readonly graph: KnowledgeGraphService,
    private readonly db: DatabaseService,
    private readonly repo: WorkRepo,
  ) {}

  @Get('stats')
  stats() {
    this.graph.ensure();
    return ok(this.graph.stats());
  }

  @Post('rebuild')
  rebuild() {
    return ok(this.graph.rebuild());
  }

  @Get('terrain')
  terrain(@Query('days') days?: string) {
    return ok(this.graph.terrain(Number(days) || 60));
  }

  @Get('niches')
  niches() {
    return ok(this.graph.niches());
  }

  @Get('overview')
  overview(@Query('limit') limit?: string) {
    return ok(this.graph.overview(Math.min(60, Number(limit) || 28)));
  }

  @Get('items/:id')
  item(@Param('id') id: string) {
    const it = this.db.get(id);
    if (!it) throw new NotFoundException('Item não encontrado');
    return ok(this.graph.jobContext(it, this.repo.getIntel(id)?.pageText));
  }
}
