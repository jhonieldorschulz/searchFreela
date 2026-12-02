import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { env } from '../common/config';
import { WorkRepo } from '../db/work.repo';
import { AnthropicProvider } from './anthropic.provider';
import { OpenAiCompatibleProvider } from './openai-compatible.provider';
import { LlmBudgetError, LlmProvider, LlmTask, LlmUnavailableError, StructuredRequest } from './provider';

export { LlmBudgetError, LlmTask, LlmUnavailableError } from './provider';

const list = (v: string) => v.split(',').map((s) => s.trim()).filter(Boolean);

/**
 * Gratuitos testados em 02/12/2026 (português + tool calling). Sem "openrouter/free": ele sorteia qualquer
 * gratuito, inclusive modelos de 1-2B que gastam os tokens raciocinando e devolvem vazio.
 */
const DEFAULT_WRITER = 'nvidia/nemotron-3-ultra-550b-a55b:free,google/gemma-4-31b-it:free,nvidia/nemotron-3.5-super-vl:free';
const DEFAULT_TRIAGE = 'nvidia/nemotron-3.5-lightning:free,google/gemma-4-26b-a4b-it:free,nvidia/nemotron-3.5-super-vl:free';

/** Escolhe o provedor pelo .env. Sem LLM_PROVIDER, usa o primeiro que tiver credencial. */
export function buildProvider(): LlmProvider | null {
  const choice = env('LLM_PROVIDER').toLowerCase() ||
    (env('OPENROUTER_API_KEY') ? 'openrouter' : env('ANTHROPIC_API_KEY') ? 'anthropic' : env('OLLAMA_MODEL') ? 'ollama' : '');
  switch (choice) {
    case 'openrouter':
      return new OpenAiCompatibleProvider({
        name: 'OpenRouter',
        baseUrl: env('OPENROUTER_URL', 'https://openrouter.ai/api/v1'),
        apiKey: env('OPENROUTER_API_KEY'),
        models: {
          writer: list(env('OPENROUTER_MODELS_WRITER', DEFAULT_WRITER)),
          triage: list(env('OPENROUTER_MODELS_TRIAGE', DEFAULT_TRIAGE)),
        },
        openRouter: { dataCollection: env('OPENROUTER_DATA_COLLECTION', 'allow') === 'deny' ? 'deny' : 'allow' },
      });
    case 'ollama':
      return new OpenAiCompatibleProvider({
        name: 'Ollama',
        baseUrl: env('OLLAMA_URL', 'http://localhost:11434/v1'),
        models: { writer: list(env('OLLAMA_MODEL', 'qwen3:8b')), triage: list(env('OLLAMA_MODEL_TRIAGE', env('OLLAMA_MODEL', 'qwen3:8b'))) },
        timeoutMs: 600000,
      });
    case 'openai':
      return new OpenAiCompatibleProvider({
        name: env('LLM_NAME', 'API compatível'),
        baseUrl: env('LLM_BASE_URL'),
        apiKey: env('LLM_API_KEY'),
        models: { writer: list(env('LLM_MODELS')), triage: list(env('LLM_MODELS_TRIAGE', env('LLM_MODELS'))) },
      });
    case 'anthropic': {
      const legacy = env('LLM_MODEL');
      return new AnthropicProvider({
        writer: [env('LLM_MODEL_WRITER', legacy || 'claude-opus-5-5')],
        triage: [env('LLM_MODEL_TRIAGE', legacy || 'claude-haiku-5-5')],
      });
    }
    default:
      return null;
  }
}

export interface LlmStatus {
  provider: string | null;
  configured: boolean;
  models: Record<LlmTask, string[]>;
  usedToday: number;
  dailyLimit: number;
  remaining: number | null;
  triageEnabled: boolean;
}

/**
 * Porta de entrada única para os agentes: escolhe o provedor, controla o orçamento diário
 * de requisições (o plano gratuito do OpenRouter permite 50/dia) e reserva cota para propostas.
 */
@Injectable()
export class LlmService {
  private readonly log = new Logger(LlmService.name);
  private provider: LlmProvider | null;

  constructor(private readonly repo: WorkRepo, provider?: LlmProvider | null) {
    this.provider = provider === undefined ? buildProvider() : provider;
    if (this.provider) this.log.log(`Motor de IA: ${this.provider.name} (${this.provider.models('writer').join(', ')})`);
  }

  get enabled(): boolean {
    return !!this.provider?.configured;
  }

  /** Limite diário de requisições. Padrão 45 no OpenRouter (cota gratuita de 50 com folga), ilimitado nos demais. */
  get dailyLimit(): number {
    const def = this.provider?.name === 'OpenRouter' ? '45' : '0';
    return Number(env('LLM_DAILY_LIMIT', def));
  }

  /** Requisições guardadas para estratégia/redação; a triagem só usa o que sobrar acima disso. */
  get reserve(): number {
    return Number(env('LLM_RESERVE_FOR_ATTACKS', this.dailyLimit ? '30' : '0'));
  }

  private key() {
    return `llm_usage:${new Date().toISOString().slice(0, 10)}`;
  }

  usedToday(): number {
    return this.repo.getKv<number>(this.key()) ?? 0;
  }

  remaining(): number | null {
    return this.dailyLimit ? Math.max(0, this.dailyLimit - this.usedToday()) : null;
  }

  /** A triagem por IA vale a pena só quando sobra cota além da reserva para propostas. */
  canTriage(): boolean {
    if (!this.enabled || env('LLM_TRIAGE', 'auto') === 'off') return false;
    const r = this.remaining();
    return r === null || r > this.reserve;
  }

  /** Garante cota para um ataque completo (estrategista + redator + crítico ≈ 4 a 6 requisições). */
  assertBudgetFor(requests: number) {
    const r = this.remaining();
    if (r !== null && r < requests) {
      throw new LlmBudgetError(
        `Cota diária de IA quase esgotada (${this.usedToday()}/${this.dailyLimit}). Volta amanhã; ` +
          'com US$ 10 de crédito no OpenRouter o limite gratuito sobe para 1.000/dia.',
      );
    }
  }

  status(): LlmStatus {
    return {
      provider: this.provider?.name ?? null,
      configured: this.enabled,
      models: { writer: this.provider?.models('writer') ?? [], triage: this.provider?.models('triage') ?? [] },
      usedToday: this.usedToday(),
      dailyLimit: this.dailyLimit,
      remaining: this.remaining(),
      triageEnabled: this.canTriage(),
    };
  }

  /** Modelo de chat LangChain do provedor ativo (OpenRouter/Ollama/compatível), ou null se não houver. */
  chatModel(task: LlmTask = 'writer') {
    if (!this.provider?.configured) throw new LlmUnavailableError();
    if (!this.provider.chatModel) {
      throw new LlmUnavailableError(`O copiloto precisa de um motor com tool calling via API OpenAI (OpenRouter ou Ollama); ${this.provider.name} não serve.`);
    }
    return this.provider.chatModel(task);
  }

  /** Registra requisições feitas fora de structured() (ex.: passos do copiloto). */
  record(requests = 1) {
    this.repo.setKv(this.key(), this.usedToday() + requests);
  }

  async structured<S extends z.ZodTypeAny>(req: StructuredRequest<S>): Promise<z.infer<S>> {
    if (!this.provider?.configured) throw new LlmUnavailableError();
    this.assertBudgetFor(1);
    try {
      const res = await this.provider.structured(req);
      this.repo.setKv(this.key(), this.usedToday() + res.requests);
      return res.value;
    } catch (e) {
      // falhas também contam na cota do OpenRouter
      this.repo.setKv(this.key(), this.usedToday() + 1);
      throw e;
    }
  }
}
