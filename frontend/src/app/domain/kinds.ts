import { AttackStage, Classe, Item, ItemKind, ItemStatus } from './types';

/** Fonte única de rótulos, cores e limiares (espelha backend/src/scoring/classes.ts). */
export const CLASS_A = 70;
export const CLASS_B = 50;

export const KIND_LABEL: Record<ItemKind, string> = { freela: 'Freela', vaga: 'Vaga remota', edital: 'Edital' };
export const KIND_TEXT: Record<ItemKind, string> = { freela: 'text-sf-freela', vaga: 'text-sf-vaga', edital: 'text-sf-edital' };

export const STATUS_LABEL: Record<ItemStatus, string> = {
  novo: 'Triagem',
  interessa: 'Preparando',
  candidatado: 'Enviada',
  conversa: 'Em conversa',
  ganho: 'Ganho',
  perdido: 'Perdido',
  descartado: 'Descartado',
};

export const CLASS_STYLE: Record<Classe, string> = {
  A: 'bg-sf-accent/20 text-sf-accent',
  B: 'bg-amber-400/15 text-amber-300',
  C: 'bg-sf-raised text-sf-muted',
};

export const CLASS_HINT: Record<Classe, string> = {
  A: `Classe A (nota ≥ ${CLASS_A}): atacar agora`,
  B: `Classe B (nota ${CLASS_B}–${CLASS_A - 1}): vale olhar`,
  C: `Classe C (nota < ${CLASS_B}): ignorar`,
};

export const STAGE_LABEL: Record<AttackStage, string> = {
  fila: 'Na fila da esteira, esperando vaga…',
  batedor: 'Batedor lendo a página do job…',
  estrategista: 'Estrategista avaliando concorrência e chance…',
  redator: 'Redator escrevendo 2 variantes…',
  critico: 'Crítico revisando as propostas…',
  pronto: 'Propostas prontas',
  ignorado: 'Estrategista recomenda não atacar',
  erro: 'Falhou',
  cancelado: 'Cancelado',
};

export const effectiveScore = (i: Item) => i.llmScore ?? i.score;
