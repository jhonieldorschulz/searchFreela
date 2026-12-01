import { z } from 'zod';

/** JSON Schema (draft 2020-12) a partir do schema Zod, no formato que OpenRouter/Ollama aceitam em response_format. */
export function toJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const js = z.toJSONSchema(schema, { target: 'draft-2020-12' }) as Record<string, unknown>;
  delete js.$schema;
  return js;
}

/** Remove raciocínio exposto (<think>…</think>) e cercas de código; devolve o primeiro objeto JSON do texto. */
export function extractJson(text: string): unknown {
  const clean = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?/gi, '')
    .trim();
  try {
    return JSON.parse(clean);
  } catch {
    const start = clean.indexOf('{');
    const end = clean.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(clean.slice(start, end + 1));
    throw new Error('A resposta não contém JSON.');
  }
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

/** Valida a resposta crua do modelo contra o schema. O erro vira instrução de reparo na nova tentativa. */
export function parseStructured<S extends z.ZodTypeAny>(schema: S, text: string): ParseResult<z.infer<S>> {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  const r = schema.safeParse(raw);
  if (r.success) return { ok: true, value: r.data };
  const issues = r.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`).join('; ');
  return { ok: false, error: `JSON fora do formato: ${issues}` };
}

/** Instrução de formato para modelos que ignoram response_format: o schema vai no próprio prompt. */
export function schemaInstruction(schema: z.ZodTypeAny): string {
  return `Responda SOMENTE com um objeto JSON válido (sem texto antes ou depois, sem markdown) que siga este JSON Schema:\n${JSON.stringify(toJsonSchema(schema))}`;
}
