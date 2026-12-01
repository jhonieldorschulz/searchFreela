import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { fetchJobPage } from '../collectors/detail';
import { env } from '../common/config';
import { Item } from '../common/types';
import { DatabaseService, itemId } from '../db/database.service';
import { Proposal, WorkRepo } from '../db/work.repo';
import { attackScore } from '../scoring/classes';
import { keywordScore } from '../scoring/keyword-scorer';
import { ProfileService } from '../scoring/profile.service';
import { buildDossier, describeItem, platformFormat } from './context';
import { LlmService } from './llm.service';
import { Critique, Drafts, EvidenceDraft, Followup, ProfileAudit, Retro, Strategy } from './schemas';

export type AttackStage = 'batedor' | 'estrategista' | 'redator' | 'critico' | 'pronto' | 'ignorado' | 'erro';
export interface AttackState {
  stage: AttackStage;
  startedAt: string;
  finishedAt?: string;
  error?: string;
}

const ESTRATEGISTA = `Você é o estrategista de um freelancer brasileiro que está começando nas plataformas (conta nova, poucas ou nenhuma avaliação).
Doutrina (A Arte da Guerra aplicada a freelas):
- Só lute batalhas que pode vencer: prefira jobs com poucos concorrentes, recentes, de clientes com histórico de pagamento, onde o arsenal tem prova direta.
- Conheça o inimigo: muitos concorrentes (>25), anúncio velho (>3 dias), cliente sem pagamento verificado ou orçamento irreal derrubam a chance.
- Escolha o terreno: nichos técnicos (integrações, APIs, IA aplicada, automação, GIS, energia) têm menos concorrência qualificada que "site simples".
- Cabeça de ponte: enquanto a conta não tem avaliações, jobs pequenos e rápidos de entrega certa valem muito (geram reputação); preço competitivo, nunca aviltante.
Seja frio e realista nas notas. Use APENAS ids que existem no arsenal. Responda em português.`;

const REDATOR = `Você escreve propostas para plataformas de freelance que ganham porque provam leitura atenta e competência, não por bajulação.
Estrutura obrigatória:
1. Gancho (1-2 frases): mostre que entendeu a dor ESPECÍFICA do cliente, citando um detalhe do job. Nada de "Olá, tudo bem?", "Sou especialista em…", "Li seu projeto com atenção".
2. Prova: 1-2 evidências REAIS do arsenal, com o que foi feito e (se houver) resultado. É PROIBIDO inventar experiência, clientes, números, prazos passados ou certificações que não estejam no perfil/arsenal.
3. Plano: 3-5 etapas curtas de como vai entregar (mostra método e reduz o risco percebido).
4. 1-2 perguntas inteligentes que mostram domínio.
5. Fechamento com próximo passo claro (sem implorar). Valor e prazo coerentes com a análise.
Tom: profissional, direto, humano, frases curtas. Sem emojis, sem markdown pesado (a plataforma mostra texto puro), sem links de contato externo.
As duas variantes devem ter abordagens realmente diferentes (ex.: A = diagnóstico + plano; B = prova + resultado + oferta de primeira entrega rápida).`;

const CRITICO = `Você é um cliente exigente que recebeu 40 propostas para este job e vai ler só as que se destacam nas 2 primeiras linhas.
Rubrica (0-100): personalização e gancho (30), prova concreta e verdadeira (25), clareza do plano (15), tamanho adequado ao limite (10), perguntas/fechamento (10), tom (10).
Se o texto afirmar qualquer experiência, número ou cliente que NÃO esteja no perfil/arsenal, marque inventouExperiencia=true e remova na versão revisada.
Sempre devolva uma versão revisada melhor (ou igual, se já estiver ótima).`;

@Injectable()
export class AgentsService {
  private readonly log = new Logger(AgentsService.name);
  readonly attacks = new Map<string, AttackState>();

  constructor(
    private readonly db: DatabaseService,
    private readonly repo: WorkRepo,
    private readonly llm: LlmService,
    private readonly profiles: ProfileService,
  ) {}

  get enabled() {
    return this.llm.enabled;
  }

  private dossier() {
    return buildDossier(this.profiles.get(), this.repo.listEvidence());
  }

  private mustGet(id: string): Item {
    const it = this.db.get(id);
    if (!it) throw new NotFoundException('Item não encontrado');
    return it;
  }

  // ---------- Batedor ----------
  async enrich(itemId: string) {
    const it = this.mustGet(itemId);
    if (it.source === 'manual' && this.repo.getIntel(itemId)?.pageText) return this.repo.getIntel(itemId)!;
    try {
      const page = await fetchJobPage(it.url);
      this.repo.saveEnrichment(itemId, page.text, page.bids);
    } catch (e) {
      // página bloqueada ou fora do ar: segue com o que a listagem trouxe
      this.log.warn(`Batedor não abriu ${it.url}: ${(e as Error).message}`);
      this.repo.saveEnrichment(itemId, null, null);
    }
    return this.repo.getIntel(itemId)!;
  }

  // ---------- Estrategista ----------
  async analyze(itemId: string): Promise<Strategy> {
    const it = this.mustGet(itemId);
    const intel = this.repo.getIntel(itemId);
    const out = await this.llm.structured({
      task: 'writer',
      context: this.dossier(),
      system: ESTRATEGISTA,
      user: `${describeItem(it, intel?.pageText)}\n\nHoje é ${new Date().toISOString().slice(0, 10)}. Analise este job e decida se vale atacar.`,
      schema: Strategy,
      effort: 'medium',
    });
    const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
    const s: Strategy = {
      ...out,
      adequacao: clamp(out.adequacao),
      chanceVitoria: clamp(out.chanceVitoria),
      evidenciasRelevantes: out.evidenciasRelevantes.filter((id) => !!this.repo.getEvidence(id)),
    };
    this.repo.saveAnalysis(itemId, s);
    if (s.propostasConcorrentes !== null && it.bids === undefined) this.repo.saveEnrichment(itemId, null, s.propostasConcorrentes);
    const nota = attackScore(s.adequacao, s.chanceVitoria);
    this.db.setLlm(itemId, nota, `${s.resumo}\n${s.decisao === 'atacar' ? '⚔ Atacar' : '✋ Ignorar'}: ${s.motivo}`);
    return s;
  }

  // ---------- Redator + Crítico ----------
  async write(itemId: string, strategy: Strategy): Promise<Proposal[]> {
    const it = this.mustGet(itemId);
    const intel = this.repo.getIntel(itemId);
    const fmt = platformFormat(it);
    const examples = this.repo.winningExamples();
    const brief = [
      describeItem(it, intel?.pageText),
      `<analise>\n${JSON.stringify(strategy, null, 1)}\n</analise>`,
      `<formato idioma="${fmt.idioma}" limite_caracteres="${fmt.maxChars}">${fmt.dicas}</formato>`,
      examples.length
        ? `<propostas_que_geraram_resposta>\n${examples.map((e) => `# ${e.title}\n${e.text}`).join('\n\n')}\n</propostas_que_geraram_resposta>`
        : '',
    ].join('\n\n');

    const drafts = await this.llm.structured({
      task: 'writer', context: this.dossier(), system: REDATOR, schema: Drafts, effort: 'medium',
      user: `${brief}\n\nEscreva as 2 variantes no idioma ${fmt.idioma}, cada uma com no máximo ${fmt.maxChars} caracteres.`,
    });

    this.attacks.set(itemId, { ...this.attacks.get(itemId)!, stage: 'critico' });
    const final = [];
    for (const v of drafts.variantes.slice(0, 2)) {
      let text = v.texto;
      let crit: Critique | null = null;
      for (let round = 0; round < 2; round++) {
        crit = await this.llm.structured({
          task: 'writer', context: this.dossier(), system: CRITICO, schema: Critique, effort: 'low',
          user: `${describeItem(it)}\n<formato idioma="${fmt.idioma}" limite_caracteres="${fmt.maxChars}" />\n<proposta>\n${text}\n</proposta>\n\nAvalie e revise.`,
        });
        const needsFix = crit.inventouExperiencia || crit.nota < 80 || text.length > fmt.maxChars;
        if (!needsFix) break;
        text = crit.versaoRevisada.trim() || text;
      }
      final.push({
        variant: v.nome || String.fromCharCode(65 + final.length),
        approach: v.abordagem,
        text: text.length > fmt.maxChars ? text.slice(0, fmt.maxChars) : text,
        price: v.preco,
        timeline: v.prazo,
        critique: crit ? { nota: crit.nota, problemas: crit.problemas, pontosFortes: crit.pontosFortes } : undefined,
        critiqueScore: crit?.nota,
      });
    }
    return this.repo.replaceDrafts(itemId, final);
  }

  // ---------- Orquestração ----------
  /** Dispara o pipeline em segundo plano; a interface acompanha por GET /items/:id/dossier. */
  startAttack(itemId: string, force = false): AttackState {
    this.mustGet(itemId);
    const cur = this.attacks.get(itemId);
    if (cur && !cur.finishedAt) return cur;
    const state: AttackState = { stage: 'batedor', startedAt: new Date().toISOString() };
    this.attacks.set(itemId, state);
    void this.attack(itemId, force).catch(() => undefined);
    return state;
  }

  async attack(itemId: string, force = false): Promise<AttackState> {
    const set = (patch: Partial<AttackState>) => {
      const s = { ...(this.attacks.get(itemId) ?? { startedAt: new Date().toISOString(), stage: 'batedor' as const }), ...patch };
      this.attacks.set(itemId, s);
      return s;
    };
    try {
      set({ stage: 'batedor' });
      await this.enrich(itemId);
      set({ stage: 'estrategista' });
      const strategy = await this.analyze(itemId);
      if (strategy.decisao === 'ignorar' && !force) return set({ stage: 'ignorado', finishedAt: new Date().toISOString() });
      set({ stage: 'redator' });
      await this.write(itemId, strategy);
      const it = this.db.get(itemId);
      if (it?.status === 'novo') this.db.updateUser(itemId, { status: 'interessa' });
      return set({ stage: 'pronto', finishedAt: new Date().toISOString() });
    } catch (e) {
      this.log.warn(`Ataque em ${itemId} falhou: ${(e as Error).message}`);
      return set({ stage: 'erro', error: (e as Error).message, finishedAt: new Date().toISOString() });
    }
  }

  /** Usado pela coleta: prepara automaticamente os melhores jobs novos (limite por execução). */
  async autoAttack(items: Item[]): Promise<number> {
    if (!this.enabled) return 0;
    const max = Number(env('AUTO_ATTACK_MAX', '3'));
    const targets = items.filter((i) => i.kind === 'freela' && i.classe === 'A').slice(0, max);
    let n = 0;
    for (const it of targets) {
      this.attacks.set(it.id, { stage: 'batedor', startedAt: new Date().toISOString() });
      const r = await this.attack(it.id);
      if (r.stage === 'pronto') n++;
    }
    return n;
  }

  // ---------- Sentinela ----------
  async followupMessage(itemId: string): Promise<string> {
    const it = this.mustGet(itemId);
    const sent = this.repo.proposalsFor(itemId).find((p) => p.status === 'enviada');
    const fmt = platformFormat(it);
    const events = this.repo.eventsFor(itemId);
    const out = await this.llm.structured({
      task: 'writer', context: this.dossier(), schema: Followup, effort: 'low',
      system: `Escreva um follow-up curto (até 400 caracteres) no idioma ${fmt.idioma} para um cliente que ainda não respondeu a uma proposta.
Traga valor novo (uma ideia, um risco que você notou, uma pergunta útil) em vez de "só passando para saber". Sem pressão, sem emojis.`,
      user: `${describeItem(it)}\n<proposta_enviada>\n${sent?.text ?? '(texto não registrado)'}\n</proposta_enviada>\n<historico>${JSON.stringify(events)}</historico>`,
    });
    return out.mensagem;
  }

  // ---------- Arsenal / perfil ----------
  async auditProfile(platform: string): Promise<ProfileAudit> {
    const idioma = /upwork|freelancer/i.test(platform) ? 'inglês' : 'português';
    const out = await this.llm.structured({
      task: 'writer', context: this.dossier(), schema: ProfileAudit, effort: 'medium',
      system: `Você é especialista em posicionamento de freelancers em ${platform}. Crie o perfil em ${idioma} para uma conta nova competir com contas antigas.
Princípios: nicho claro (não "faço de tudo"), resultado antes de tecnologia, prova real do arsenal (nunca invente), serviços produtizados com escopo fechado para conseguir as primeiras avaliações rápido.`,
      user: `Monte o perfil ideal para ${platform}.`,
    });
    this.repo.setKv(`audit:${platform.toLowerCase()}`, { ...out, at: new Date().toISOString() });
    return out;
  }

  async draftEvidence(notes: string): Promise<EvidenceDraft> {
    return this.llm.structured({
      task: 'writer', context: this.dossier(), schema: EvidenceDraft, effort: 'low',
      system: `Você entrevista um profissional para montar estudos de caso honestos a partir de anotações soltas.
Use apenas o que está nas anotações e no perfil. NUNCA invente números, clientes ou resultados: deixe vazio e pergunte em "perguntas".`,
      user: `<anotacoes>\n${notes}\n</anotacoes>\n\nTransforme em um estudo de caso estruturado.`,
    });
  }

  /** Lacunas: o que o mercado pede nos jobs bons × o que o arsenal prova. */
  gaps() {
    const profile = this.profiles.get();
    const evidence = this.repo.listEvidence();
    const proven = new Set(evidence.flatMap((e) => e.stack.map((s) => s.toLowerCase())));
    const proofText = evidence.map((e) => `${e.title} ${e.solution ?? ''} ${e.stack.join(' ')}`.toLowerCase()).join(' ');
    const declared = new Set([...profile.skills.fortes, ...profile.skills.medias].map((s) => s.toLowerCase()));
    return this.repo.demandedTags(50).slice(0, 40).map(({ tag, count }) => ({
      tag,
      count,
      status: proven.has(tag) || proofText.includes(tag) ? ('provado' as const) : declared.has(tag) ? ('sem-prova' as const) : ('fora' as const),
    }));
  }

  // ---------- Aprendizado ----------
  async retro(): Promise<Retro & { at: string }> {
    const data = this.repo.recentOutcomes(30);
    const funnel = this.repo.funnel(30);
    const out = await this.llm.structured({
      task: 'writer', context: this.dossier(), schema: Retro, effort: 'medium',
      system: 'Você é o analista de resultados de um freelancer. Seja específico e baseado nos dados; se houver poucos dados, diga isso e foque em ritmo e qualidade.',
      user: `<funil_30d>${JSON.stringify(funnel)}</funil_30d>\n<propostas_enviadas>${JSON.stringify(data)}</propostas_enviadas>\n\nFaça a retrospectiva.`,
    });
    const res = { ...out, at: new Date().toISOString() };
    this.repo.setKv('retro', res);
    return res;
  }

  // ---------- Colar vaga ----------
  async importJob(input: { url?: string; text?: string; title?: string; source?: string }): Promise<Item> {
    const url = input.url?.trim();
    let text = input.text?.trim() ?? '';
    let title = input.title?.trim();
    let bids: number | null = null;
    if (url && !text) {
      const page = await fetchJobPage(url);
      text = page.text;
      bids = page.bids;
      title ||= page.title;
    }
    if (!text && !url) throw new Error('Informe o link ou cole o texto do job.');
    title ||= text.split('\n').find((l) => l.trim().length > 8)?.trim().slice(0, 140) ?? 'Job importado';
    const sourceName = input.source?.trim() || (url ? hostLabel(url) : 'Manual');
    const externalId = url ?? `texto-${Date.now()}`;
    this.db.upsert('manual', sourceName, 'freela', [
      { externalId, title, url: url ?? 'about:blank', description: text.slice(0, 1500), bids: bids ?? undefined },
    ]);
    const id = itemId('manual', externalId);
    this.repo.saveEnrichment(id, text.slice(0, 9000), bids);
    const it = this.db.get(id)!;
    const s = keywordScore(it, this.profiles.get());
    this.db.setScore(id, s.score, s.reasons);
    return this.db.get(id)!;
  }
}

function hostLabel(url: string) {
  try {
    const h = new URL(url).hostname.replace(/^www\./, '');
    if (h.includes('upwork')) return 'Upwork';
    if (h.includes('workana')) return 'Workana';
    if (h.includes('99freelas')) return '99Freelas';
    if (h.includes('freelancer')) return 'Freelancer.com';
    if (h.includes('fiverr')) return 'Fiverr';
    return h;
  } catch {
    return 'Manual';
  }
}
