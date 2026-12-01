import { Item, RawItem, ItemKind } from '../common/types';
import { Profile } from './profile';

export const fold = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function has(text: string, term: string): boolean {
  const t = fold(term).trim();
  if (!t) return false;
  return new RegExp(`(^|[^a-z0-9])${esc(t)}($|[^a-z0-9])`).test(text);
}

export interface ScoreResult {
  score: number;
  reasons: string[];
}

type Scorable = Pick<RawItem, 'title' | 'description' | 'tags' | 'contract' | 'location' | 'deadline' | 'company' | 'bids'> & {
  kind: ItemKind;
};

/** Nota de 0 a 100 baseada no perfil (sem custo, roda em todo item). */
export function keywordScore(item: Scorable | Item, p: Profile, now = new Date()): ScoreResult {
  const title = fold(item.title ?? '');
  const body = fold([item.description, (item.tags ?? []).join(' '), item.company].filter(Boolean).join(' '));
  const all = `${title} ${body}`;
  let score = 0;
  const reasons: string[] = [];
  const hit = (terms: string[], wTitle: number, wBody: number, label: string, cap: number): number => {
    let pts = 0;
    const found: string[] = [];
    for (const term of terms) {
      if (has(title, term)) { pts += wTitle; found.push(term); }
      else if (has(body, term)) { pts += wBody; found.push(term); }
    }
    pts = Math.min(pts, cap);
    if (pts) { score += pts; reasons.push(`${label}: ${found.slice(0, 6).join(', ')}`); }
    return found.length;
  };

  if (item.kind === 'edital') {
    for (const proj of p.projetos) hit(proj.palavrasChave, 18, 10, `Projeto ${proj.nome}`, 45);
    hit(p.skills.dominio, 10, 5, 'Área de domínio', 20);
    hit(['empresa', 'startup', 'pme', 'microempresa', 'subvencao', 'inovacao'], 6, 4, 'Público empresa/inovação', 15);
    if (/\bict\b/.test(all) && !/empresa|startup/.test(all)) { score -= 10; reasons.push('Parece restrito a ICTs'); }
    if (/esporte|patrocinio|cultura|carnaval|idoso|infancia/.test(all)) { score -= 5; reasons.push('Tema de patrocínio/social'); }
    score += 10; // base: edital aberto já é relevante para monitorar
  } else {
    const strong = hit(p.skills.fortes, 20, 10, 'Skills fortes', 60);
    if (strong >= 2) { score += 15; reasons.push('Várias skills fortes combinam'); }
    hit(p.skills.medias, 8, 4, 'Skills', 25);
    hit(p.skills.dominio, 10, 6, 'Domínio', 20);
    const contract = fold(item.contract ?? '');
    if (item.kind === 'vaga') {
      if (/\bpj\b|contractor|freelanc|autonomo|contract\b/.test(`${contract} ${all}`)) { score += 10; reasons.push('Contrato PJ/contractor'); }
      if (/\bclt\b|efetivo/.test(contract)) { score -= 8; reasons.push('Regime CLT'); }
      const loc = fold(item.location ?? '');
      if (loc && !/remot|brazil|brasil|latam|latin|americas|worldwide|anywhere|global/.test(loc)) {
        score -= 15; reasons.push(`Restrição de local: ${item.location}`);
      }
    }
  }

  // "Conhece o inimigo": job freela saturado de propostas é batalha difícil para conta nova
  if (item.kind === 'freela' && typeof item.bids === 'number') {
    if (item.bids > 50) { score -= 20; reasons.push(`Concorrência alta: ${item.bids} propostas`); }
    else if (item.bids > 25) { score -= 10; reasons.push(`Concorrência: ${item.bids} propostas`); }
    else if (item.bids <= 5) { score += 5; reasons.push(`Pouca concorrência: ${item.bids} propostas`); }
  }

  const neg = p.palavrasNegativas.filter((t) => has(all, t));
  if (neg.length) { score -= 25; reasons.push(`Palavras negativas: ${neg.join(', ')}`); }

  if (item.deadline && new Date(item.deadline) < now) { score = Math.min(score, 5); reasons.push('Prazo encerrado'); }

  return { score: Math.max(0, Math.min(100, Math.round(score))), reasons };
}
