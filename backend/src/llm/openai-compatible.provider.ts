import { Logger } from '@nestjs/common';
import { ChatOpenAI } from '@langchain/openai';
import { z } from 'zod';
import { LlmProvider, LlmTask, LlmUnavailableError, StructuredRequest, StructuredResult } from './provider';
import { parseStructured, schemaInstruction, toJsonSchema } from './structured';

export interface OpenAiCompatibleConfig {
  name: string;
  baseUrl: string;
  apiKey?: string;
  /** Modelos por tarefa, em ordem de preferência (o OpenRouter tenta o próximo se o anterior falhar). */
  models: Record<LlmTask, string[]>;
  /** Recursos exclusivos do OpenRouter: fallback entre modelos, roteamento por provedor, raciocínio oculto. */
  openRouter?: { dataCollection: 'allow' | 'deny' };
  timeoutMs?: number;
  /** Para testes. */
  fetchImpl?: typeof fetch;
}

/**
 * Um cliente para qualquer API no formato OpenAI Chat Completions:
 * OpenRouter (nuvem, modelos gratuitos), Ollama e LM Studio (locais), Groq etc.
 * Sem SDK: fetch puro, para controlar fallback, reparo de JSON e custo.
 */
export class OpenAiCompatibleProvider implements LlmProvider {
  private readonly log = new Logger(OpenAiCompatibleProvider.name);
  readonly name: string;

  constructor(private readonly cfg: OpenAiCompatibleConfig) {
    this.name = cfg.name;
  }

  get configured(): boolean {
    return !!this.cfg.baseUrl && (!this.cfg.openRouter || !!this.cfg.apiKey);
  }

  models(task: LlmTask): string[] {
    return this.cfg.models[task].length ? this.cfg.models[task] : this.cfg.models.writer;
  }

  /**
   * O mesmo endpoint, visto pelo LangChain: ChatOpenAI apontado para OpenRouter/Ollama.
   * No OpenRouter, a lista de modelos vai em "models" (fallback) e "openrouter/free" escolhe um gratuito com tool calling.
   */
  chatModel(task: LlmTask) {
    const models = this.models(task);
    const extra: Record<string, unknown> = {};
    if (this.cfg.openRouter) {
      if (models.length > 1) extra.models = models;
      extra.provider = { data_collection: this.cfg.openRouter.dataCollection, require_parameters: true };
    }
    return new ChatOpenAI({
      model: models[0],
      apiKey: this.cfg.apiKey || 'sem-chave',
      temperature: 0.2,
      maxRetries: 1,
      timeout: this.cfg.timeoutMs ?? 120000,
      modelKwargs: extra,
      configuration: {
        baseURL: this.cfg.baseUrl,
        defaultHeaders: this.cfg.openRouter ? { 'HTTP-Referer': 'https://github.com/searchfreela', 'X-Title': 'searchFreela' } : undefined,
      },
    });
  }

  async structured<S extends z.ZodTypeAny>(req: StructuredRequest<S>): Promise<StructuredResult<z.infer<S>>> {
    if (!this.configured) throw new LlmUnavailableError();
    const models = this.models(req.task);
    // O schema vai também no prompt: modelos gratuitos nem sempre respeitam response_format.
    const system = [req.context, req.system, schemaInstruction(req.schema)].filter(Boolean).join('\n\n');
    const messages: { role: string; content: string }[] = [
      { role: 'system', content: system },
      { role: 'user', content: req.user },
    ];
    let requests = 0;
    let lastError = '';
    // 1 chamada + até 2 reparos quando o JSON vem fora do formato
    for (let attempt = 0; attempt < 3; attempt++) {
      const { content, model } = await this.call(req, models, messages);
      requests++;
      const parsed = parseStructured(req.schema, content);
      if (parsed.ok) return { value: parsed.value, model, requests };
      lastError = parsed.error;
      this.log.warn(`${model}: ${parsed.error} (tentativa ${attempt + 1})`);
      messages.push(
        { role: 'assistant', content: content.slice(0, 6000) },
        { role: 'user', content: `Sua resposta não é válida (${parsed.error}). Responda novamente APENAS com o JSON corrigido, completo.` },
      );
    }
    throw new Error(`O modelo não devolveu JSON válido após 3 tentativas: ${lastError}`);
  }

  private async call(req: StructuredRequest<z.ZodTypeAny>, models: string[], messages: { role: string; content: string }[]) {
    const body: Record<string, unknown> = {
      model: models[0],
      messages,
      max_tokens: req.maxTokens ?? 6000,
      temperature: req.task === 'triage' ? 0.1 : 0.4,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'resposta', strict: true, schema: toJsonSchema(req.schema) },
      },
    };
    if (this.cfg.openRouter) {
      if (models.length > 1) body.models = models;
      body.provider = { require_parameters: false, allow_fallbacks: true, data_collection: this.cfg.openRouter.dataCollection };
      body.reasoning = { effort: req.effort ?? (req.task === 'triage' ? 'low' : 'medium'), exclude: true };
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.cfg.apiKey) headers.Authorization = `Bearer ${this.cfg.apiKey}`;
    if (this.cfg.openRouter) headers['X-Title'] = 'searchFreela';

    const doFetch = this.cfg.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await doFetch(`${this.cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 180000),
      });
    } catch (e) {
      throw new Error(`${this.name} não respondeu (${(e as Error).message}). ${this.cfg.openRouter ? '' : 'O servidor local está rodando?'}`);
    }
    const text = await res.text();
    if (!res.ok) throw new Error(this.explain(res.status, text));
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`${this.name} devolveu uma resposta inesperada.`);
    }
    if (json.error) throw new Error(this.explain(json.error.code ?? 500, JSON.stringify(json.error)));
    const choice = json.choices?.[0];
    const content: string = choice?.message?.content ?? '';
    if (!content.trim()) throw new Error(`${json.model ?? models[0]} devolveu resposta vazia (finish_reason: ${choice?.finish_reason ?? '?'}).`);
    return { content, model: String(json.model ?? models[0]) };
  }

  private explain(status: number, body: string): string {
    const detail = body.slice(0, 300);
    if (status === 401) return `${this.name}: chave inválida (401).`;
    if (status === 402) return `${this.name}: sem créditos para este modelo (402). Use modelos ":free" ou "openrouter/free".`;
    if (status === 429) return `${this.name}: limite de requisições atingido (429). No plano gratuito do OpenRouter são 50/dia e 20/min.`;
    if (status === 404) return `${this.name}: modelo não encontrado ou sem provedor compatível (404). Revise os modelos no .env. ${detail}`;
    return `${this.name}: erro ${status}. ${detail}`;
  }
}
