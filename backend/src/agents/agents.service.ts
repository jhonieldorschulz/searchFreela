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
import { LlmService } from '../llm/llm.service';
import { KnowledgeGraphService } from '../graph/knowledge-graph.service';
import { UNTRUSTED_RULE, guardProposal, scanUntrusted } from '../security/guards';
import { stripClaims, stripInternalRefs, unlistedClaims, unsupportedClaims, verifiedClaims } from './claims';
import { AttackDeps, Draft, buildAttackGraph, needsRevision } from './attack.graph';
import { CritiqueBatch, Drafts, EvidenceDraft, Followup, ProfileAudit, Retro, Strategy } from './schemas';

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
Seja frio e realista nas notas. Use APENAS ids que existem no arsenal. Responda em português.
${UNTRUSTED_RULE}`;

const REDATOR = `Você escreve propostas para plataformas de freelance que ganham porque provam leitura atenta e competência, não por bajulação.
Estrutura obrigatória:
1. Gancho (1-2 frases): mostre que entendeu a dor ESPECÍFICA do cliente, citando um detalhe do job. Nada de "Olá, tudo bem?", "Sou especialista em…", "Li seu projeto com atenção".
2. Prova: 1-2 evidências REAIS do arsenal, com o que foi feito e (se houver) resultado. É PROIBIDO inventar experiência, clientes, números, prazos passados ou certificações que não estejam no perfil/arsenal.
   Ao citar um projeto, diga SÓ o que está escrito nele (título, solução, stack, resultado). Não acrescente detalhes plausíveis:
   se o arsenal diz "SaaS de acompanhamento de atletas", não diga que ele tinha pagamentos, webhooks ou chatbot.
   O que você sabe fazer mas não tem prova vai no PLANO, no futuro ("vou implementar idempotência nos webhooks"), nunca como "já fiz".
   Nunca diga "já fiz exatamente isso" se o arsenal não mostrar exatamente isso.
   Escreva a prova em linguagem natural, como um profissional contaria: cite o projeto pelo nome, sem "id", sem aspas
   copiadas e sem despejar a lista de stack/etiquetas (o cliente não liga para "subvenção, centelha"). Fiel ao arsenal, mas humano.
3. Plano: 3-5 etapas curtas de como vai entregar (mostra método e reduz o risco percebido).
4. 1-2 perguntas inteligentes que mostram domínio.
5. Fechamento com próximo passo claro (sem implorar). Valor e prazo = precoSugerido e prazoSugerido da análise
   (não invente outro valor; respeite a faixa que o cliente publicou, a menos que a análise justifique sair dela).
Tom: profissional, direto, humano, frases curtas. Sem emojis, sem markdown pesado (a plataforma mostra texto puro), sem links de contato externo.
As duas variantes devem ter abordagens realmente diferentes (ex.: A = diagnóstico + plano; B = prova + resultado + oferta de primeira entrega rápida).
Nunca inclua e-mail, telefone, WhatsApp ou links que não estejam no perfil/arsenal.
${UNTRUSTED_RULE}`;

const CRITICO = `Você é um cliente exigente que recebeu 40 propostas para este job e vai ler só as que se destacam nas 2 primeiras linhas.
Rubrica (0-100): personalização e gancho (30), prova concreta e verdadeira (25), clareza do plano (15), tamanho adequado ao limite (10), perguntas/fechamento (10), tom (10).
Checagem de fatos (obrigatória): em "afirmacoes", liste CADA frase que afirma experiência passada ("já fiz", "implementei", "construí", "no projeto X…"),
cliente, número ou resultado. Para cada uma, copie em "fonte" o trecho LITERAL do perfil/arsenal que a prova. Um sistema confere as citações:
citação inventada ou parafraseada conta como mentira. Se o arsenal não tem o detalhe (ex.: diz "SaaS de atletas" e a frase fala em "fluxo de cobrança"), fonte = "".
Se alguma afirmação não tiver fonte, marque inventouExperiencia=true e, na versão revisada, troque por plano no futuro ou remova.
Remova da versão revisada qualquer e-mail, telefone, convite para contato externo ou link fora do perfil/arsenal.
Avalie TODAS as variantes recebidas, na mesma ordem. Sempre devolva uma versão revisada melhor (ou igual, se já estiver ótima).
${UNTRUSTED_RULE}`;

@Injectable()
export class AgentsService {
  private readonly log = new Logger(AgentsService.name);
  readonly attacks = new Map<string, AttackState>();

  constructor(
    private readonly db: DatabaseService,
    private readonly repo: WorkRepo,
    private readonly llm: LlmService,
    private readonly profiles: ProfileService,
    private readonly graph: KnowledgeGraphService,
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

  /**
   * Batedor + varredura de prompt injection (conteúdo de terceiros) + consulta ao grafo de conhecimento
   * (GraphRAG: provas do Arsenal ligadas às skills do job e jobs parecidos com seus desfechos).
   */
  async scout(itemId: string): Promise<{ injectionFlags: string[]; graphHints: string }> {
    const intel = await this.enrich(itemId);
    const it = this.mustGet(itemId);
    const flags = scanUntrusted(`${it.title}\n${it.description ?? ''}\n${intel.pageText ?? ''}`).flags;
    if (flags.length) this.log.warn(`Possível prompt injection em ${itemId}: ${flags.join('; ')}`);
    return { injectionFlags: flags, graphHints: this.graphHints(it, intel.pageText) };
  }

  /** Resumo do grafo para o estrategista: dados calculados por código, não pelo modelo. */
  graphHints(it: Item, pageText?: string | null): string {
    try {
      const g = this.graph.jobContext(it, pageText);
      if (!g.skills.length) return '';
      return [
        '<grafo_de_conhecimento descricao="Calculado por código a partir das skills do job, do Arsenal e do histórico. Use como pista e confirme no arsenal.">',
        JSON.stringify({
          skills_do_job: g.skills,
          provas_sugeridas: g.evidence.map((e) => ({ id: e.id, titulo: e.title, por: e.via })),
          jobs_parecidos: g.similar.map((s) => ({ titulo: s.title, plataforma: s.source, status: s.status, nota: s.score, em_comum: s.shared })),
        }, null, 1),
        '</grafo_de_conhecimento>',
      ].join('\n');
    } catch (e) {
      this.log.warn(`Grafo indisponível para ${it.id}: ${(e as Error).message}`);
      return '';
    }
  }

  // ---------- Estrategista ----------
  async analyze(itemId: string, injectionFlags: string[] = [], graphHints = ''): Promise<Strategy> {
    const it = this.mustGet(itemId);
    const intel = this.repo.getIntel(itemId);
    const out = await this.llm.structured({
      task: 'writer',
      context: this.dossier(),
      system: ESTRATEGISTA,
      user: `${describeItem(it, intel?.pageText)}\n${graphHints}\n\nHoje é ${new Date().toISOString().slice(0, 10)}. Analise este job e decida se vale atacar.`,
      schema: Strategy,
      effort: 'medium',
    });
    const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
    const s: Strategy = {
      ...out,
      // modelos gratuitos às vezes despejam a análise inteira no resumo
      resumo: out.resumo.length > 700 ? `${out.resumo.slice(0, 700).replace(/\s+\S*$/, '')}…` : out.resumo,
      adequacao: clamp(out.adequacao),
      chanceVitoria: clamp(out.chanceVitoria),
      evidenciasRelevantes: out.evidenciasRelevantes.filter((id) => !!this.repo.getEvidence(id)),
      riscos: [...out.riscos, ...injectionFlags.map((f) => `Texto do job ${f} (possível armadilha/prompt injection)`)],
    };
    this.repo.saveAnalysis(itemId, s);
    if (s.propostasConcorrentes !== null && it.bids === undefined) this.repo.saveEnrichment(itemId, null, s.propostasConcorrentes);
    const nota = attackScore(s.adequacao, s.chanceVitoria);
    this.db.setLlm(itemId, nota, `${s.resumo}\n${s.decisao === 'atacar' ? '⚔ Atacar' : '✋ Ignorar'}: ${s.motivo}`);
    return s;
  }

  // ---------- Redator ----------
  private allowedLinks(): string[] {
    const p = this.profiles.get();
    return [...(p.links ?? []).map((l) => l.url), ...this.repo.listEvidence().flatMap((e) => e.links)];
  }

  async write(itemId: string, strategy: Strategy): Promise<Draft[]> {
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
    const out = await this.llm.structured({
      task: 'writer', context: this.dossier(), system: REDATOR, schema: Drafts, effort: 'medium',
      user: `${brief}\n\nEscreva as 2 variantes no idioma ${fmt.idioma}, cada uma com no máximo ${fmt.maxChars} caracteres.`,
    });
    const links = this.allowedLinks();
    return out.variantes.slice(0, 2).map((v, i) => ({
      variant: v.nome?.trim() || String.fromCharCode(65 + i),
      approach: v.abordagem,
      text: v.texto.trim(),
      price: v.preco,
      timeline: v.prazo,
      guardIssues: guardProposal(v.texto, links),
    }));
  }

  // ---------- Crítico ----------
  async critique(itemId: string, drafts: Draft[]): Promise<Draft[]> {
    const it = this.mustGet(itemId);
    const fmt = platformFormat(it);
    const min = this.criticMin;
    // só reavalia o que ainda não passou na régua (economiza cota)
    const pending = drafts.filter((d) => !d.critique || needsRevision(d, min));
    if (!pending.length) return drafts;
    const payload = pending
      .map((d) => {
        const extra = [...(d.guardIssues ?? []), ...(d.text.length > fmt.maxChars ? [`passa do limite de ${fmt.maxChars} caracteres`] : [])];
        return `<variante nome="${d.variant}">\n${d.text}\n</variante>${extra.length ? `\n<problemas_detectados variante="${d.variant}">${extra.join('; ')}</problemas_detectados>` : ''}`;
      })
      .join('\n');
    const out = await this.llm.structured({
      task: 'writer', context: this.dossier(), system: CRITICO, schema: CritiqueBatch, effort: 'low',
      user: `${describeItem(it)}\n<formato idioma="${fmt.idioma}" limite_caracteres="${fmt.maxChars}" />\n${payload}\n\nAvalie e revise cada variante.`,
    });
    const links = this.allowedLinks();
    const corpus = this.dossier();
    return drafts.map((d) => {
      const c = out.avaliacoes.find((a) => a.variante?.trim().toUpperCase() === d.variant.toUpperCase());
      if (!c || !pending.includes(d)) return d;
      // o modelo cita, o código confere: citação que não existe no perfil/arsenal = afirmação sem prova
      const verified = verifiedClaims(c.afirmacoes ?? [], corpus);
      // + rede de segurança: frase com "já fiz"/"I've built" que o crítico nem listou também precisa de prova
      const unsupported = [...unsupportedClaims(c.afirmacoes ?? [], corpus), ...unlistedClaims(d.text, verified, corpus)];
      const invented = c.inventouExperiencia || unsupported.length > 0;
      const fix = invented || c.nota < min || !!d.guardIssues?.length || d.text.length > fmt.maxChars;
      const text = fix && c.versaoRevisada.trim() ? c.versaoRevisada.trim() : d.text;
      if (unsupported.length) this.log.warn(`Variante ${d.variant} de ${itemId}: ${unsupported.length} afirmação(ões) sem prova no Arsenal`);
      return {
        ...d,
        text: text.length > fmt.maxChars ? text.slice(0, fmt.maxChars) : text,
        critique: {
          nota: invented ? Math.min(c.nota, 60) : c.nota,
          problemas: [...c.problemas, ...unsupported.map((u) => `Afirmação sem prova no Arsenal: "${u.slice(0, 160)}"`)],
          pontosFortes: c.pontosFortes,
        },
        guardIssues: guardProposal(text, links),
        unsupported,
        verified,
      };
    });
  }

  /**
   * Antes de salvar: se o orçamento de revisões acabou e uma afirmação sem prova continua no texto,
   * a frase sai. Sem LLM, determinístico.
   */
  private finalize(draft: Draft): Draft {
    const d = { ...draft, text: stripInternalRefs(draft.text) };
    // a última versão revisada não passou pelo crítico: confere de novo, só com código
    const pending = [...(d.unsupported ?? []), ...unlistedClaims(d.text, d.verified ?? [], this.dossier())];
    if (!pending.length) return d;
    const { text, removed } = stripClaims(d.text, pending);
    if (!removed.length) return d;
    this.log.warn(`Variante ${d.variant}: removidas ${removed.length} frase(s) sem prova`);
    return {
      ...d,
      text,
      critique: d.critique && { ...d.critique, problemas: [...d.critique.problemas, ...removed.map((r) => `Removido por falta de prova: "${r.slice(0, 160)}"`)] },
    };
  }

  private get criticMin() {
    return Number(env('CRITIC_MIN_SCORE', '80'));
  }

  // ---------- Orquestração (LangGraph) ----------
  private attackGraph() {
    const deps: AttackDeps = {
      onStage: (id, stage) => this.attacks.set(id, { ...(this.attacks.get(id) ?? { startedAt: new Date().toISOString() }), stage }),
      scout: (id) => this.scout(id),
      strategize: (id, flags, hints) => this.analyze(id, flags, hints),
      write: (id, s) => this.write(id, s),
      critique: (id, d) => this.critique(id, d),
      save: async (id, drafts) => {
        this.repo.replaceDrafts(id, drafts.map((x) => this.finalize(x)).map((d) => ({
          variant: d.variant, approach: d.approach, text: d.text, price: d.price, timeline: d.timeline,
          critique: d.critique
            ? { ...d.critique, problemas: [...d.critique.problemas, ...(d.guardIssues ?? []).map((g) => `Ainda: ${g}`)] }
            : undefined,
          critiqueScore: d.critique?.nota,
        })));
        if (this.db.get(id)?.status === 'novo') this.db.updateUser(id, { status: 'interessa' });
      },
      minScore: this.criticMin,
      // com cota gratuita, 1 rodada de revisão; com cota livre, 2
      maxRounds: Number(env('CRITIC_MAX_ROUNDS', this.llm.dailyLimit ? '1' : '2')),
    };
    return buildAttackGraph(deps);
  }

  /** Dispara o grafo em segundo plano; a interface acompanha por GET /items/:id/dossier. */
  startAttack(itemId: string, force = false): AttackState {
    this.mustGet(itemId);
    const cur = this.attacks.get(itemId);
    if (cur && !cur.finishedAt) return cur;
    this.llm.assertBudgetFor(3);
    const state: AttackState = { stage: 'batedor', startedAt: new Date().toISOString() };
    this.attacks.set(itemId, state);
    void this.attack(itemId, force).catch(() => undefined);
    return state;
  }

  async attack(itemId: string, force = false): Promise<AttackState> {
    const finish = (patch: Partial<AttackState>) => {
      const s = { ...(this.attacks.get(itemId) ?? { startedAt: new Date().toISOString(), stage: 'batedor' as const }), ...patch, finishedAt: new Date().toISOString() };
      this.attacks.set(itemId, s);
      return s;
    };
    try {
      this.attacks.set(itemId, { stage: 'batedor', startedAt: new Date().toISOString() });
      const out = await this.attackGraph().invoke({ itemId, force });
      return finish({ stage: out.outcome === 'ignorado' ? 'ignorado' : 'pronto' });
    } catch (e) {
      this.log.warn(`Ataque em ${itemId} falhou: ${(e as Error).message}`);
      return finish({ stage: 'erro', error: (e as Error).message });
    }
  }

  /** Usado pela coleta: prepara automaticamente os melhores jobs novos (limitado pela cota). */
  async autoAttack(items: Item[]): Promise<number> {
    if (!this.enabled) return 0;
    const max = Number(env('AUTO_ATTACK_MAX', this.llm.dailyLimit ? '1' : '3'));
    const targets = items.filter((i) => i.kind === 'freela' && i.classe === 'A').slice(0, max);
    let n = 0;
    for (const it of targets) {
      const r = this.llm.remaining();
      if (r !== null && r < this.llm.reserve / 2) break; // guarda cota para os ataques que você escolher
      const res = await this.attack(it.id);
      if (res.stage === 'pronto') n++;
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
