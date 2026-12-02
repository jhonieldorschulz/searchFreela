/**
 * Verificação de afirmações: "o modelo cita, o código confere".
 *
 * Modelos (principalmente os gratuitos) completam lacunas do Arsenal inventando experiência, e um crítico do mesmo
 * porte costuma não perceber. Por isso o crítico não julga sozinho: para cada afirmação de experiência passada ele
 * precisa COPIAR o trecho do perfil/arsenal que a sustenta, e este código verifica se o trecho existe de verdade.
 * Citação que não existe = afirmação sem prova, e a frase sai da proposta.
 */

export interface Claim {
  trecho: string;
  fonte: string;
}

const STOP = new Set(
  'a o e de da do das dos em no na nos nas um uma uns umas com por para que se ao aos as os the and of to in on for with is are'.split(' '),
);

export const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, ' ')
    .replace(/\.(?![a-z0-9])|(?<![a-z0-9])\./g, ' ') // ponto só dentro de token (node.js), não no fim da frase
    .replace(/\s+/g, ' ')
    .trim();

const words = (s: string) => normalize(s).split(' ').filter((w) => w.length >= 3 && !STOP.has(w));

/**
 * A citação existe no corpus? Aceita pequenas variações de pontuação/acentos (normalização) e, para citações
 * longas, até 10% de palavras fora do lugar. Citação curta demais (< 12 caracteres) não prova nada.
 */
export function quoteExists(quote: string, corpus: string): boolean {
  const q = normalize(quote);
  if (q.length < 12) return false;
  const c = normalize(corpus);
  if (c.includes(q)) return true;
  const qw = words(quote);
  if (qw.length < 4) return false;
  const cw = new Set(c.split(' '));
  return qw.filter((w) => cw.has(w)).length / qw.length >= 0.9;
}

/** Remove referências internas que vazam para o cliente: "(id 3)", "arsenal", "evidência #2". */
export function stripInternalRefs(text: string): string {
  return text
    .replace(/\s*\((?:id|evid[eê]ncia)\s*#?\d+\)/gi, '')
    .replace(/\b(?:evid[eê]ncia|prova)\s*#\d+\b/gi, '')
    .replace(/[ \t]+([,.;:])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ');
}

/** Marcas de experiência passada em primeira pessoa (PT e EN). */
const PAST =
  /\b(j[aá] (fiz|entreguei|constru[ií]|implementei|desenvolvi|trabalhei|atuei|criei|integrei)|implementei|constru[ií](mos)?|desenvolvi|entreguei|atuei|trabalhei|criei|integrei|liderei|minha experi[eê]ncia|tenho experi[eê]ncia|i'?ve (already )?(built|shipped|delivered|developed|worked|implemented|led|created)|i (built|shipped|delivered|developed|implemented|led|created)|my (experience|background)|what i use daily|in real products)\b/i;

const sentences = (text: string) =>
  text
    .split('\n')
    .flatMap((l) => l.split(/(?<=[.!?])\s+/))
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Rede de segurança para o que o crítico nem listou: toda frase com marca de experiência passada precisa
 * corresponder a uma afirmação já verificada, ou ter quase todas as palavras presentes no perfil/arsenal.
 */
export function unlistedClaims(text: string, verified: string[], corpus: string): string[] {
  const cw = new Set(normalize(corpus).split(' '));
  return sentences(text).filter((s) => {
    if (!PAST.test(s)) return false;
    if (verified.some((v) => sameClaim(s, v) || sameClaim(v, s))) return false;
    const w = words(s);
    return !(w.length && w.filter((x) => cw.has(x)).length / w.length >= 0.6);
  });
}

/** Afirmações listadas pelo crítico cuja citação existe no corpus. */
export function verifiedClaims(claims: Claim[], corpus: string): string[] {
  return claims.filter((c) => c.trecho?.trim() && quoteExists(c.fonte ?? '', corpus)).map((c) => c.trecho.trim());
}

/** Afirmações cuja fonte não foi encontrada no perfil/arsenal. */
export function unsupportedClaims(claims: Claim[], corpus: string): string[] {
  return claims.filter((c) => c.trecho?.trim() && !quoteExists(c.fonte ?? '', corpus)).map((c) => c.trecho.trim());
}

/**
 * Último recurso, sem LLM: remove da proposta as frases que contêm afirmações sem prova.
 * Usado quando o orçamento de revisões acabou e a afirmação continua no texto.
 */
export function stripClaims(text: string, claims: string[]): { text: string; removed: string[] } {
  const removed: string[] = [];
  const targets = claims.filter((c) => normalize(c).length >= 12);
  const out = text
    .split('\n')
    .map((line) =>
      line
        .split(/(?<=[.!?])\s+/)
        .map((sentence) => {
          // corta a oração (separada por travessão ou ponto e vírgula), não a frase inteira: o gancho costuma dividir frase com a afirmação
          const clauses = sentence.split(/(\s+[—–]\s+|;\s+)/);
          const kept: string[] = []; // oração, separador, oração, separador…
          for (let i = 0; i < clauses.length; i += 2) {
            const clause = clauses[i];
            if (targets.some((t) => sameClaim(clause, t))) {
              removed.push(clause.trim());
              continue;
            }
            kept.push(clause, clauses[i + 1] ?? '');
          }
          let s = kept.join('').trim().replace(/(\s+[—–]|;)$/, '');
          if (s && s !== sentence.trim() && !/[.!?]$/.test(s)) s += '.';
          return s;
        })
        .filter(Boolean)
        .join(' '),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { text: out, removed };
}

/** Mesma afirmação, ainda que reescrita: ≥ 75% das palavras de conteúdo em comum (ou uma contém a outra). */
function sameClaim(clause: string, claim: string): boolean {
  const a = normalize(clause);
  const b = normalize(claim);
  if (a.length < 12) return false;
  if (a.includes(b) || (b.includes(a) && a.length >= 20)) return true;
  const cw = words(claim);
  const aw = new Set(words(clause));
  return cw.length >= 4 && cw.filter((w) => aw.has(w)).length / cw.length >= 0.75;
}
