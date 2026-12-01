/**
 * Regra única de classificação (usada no banco, nos alertas, nos agentes e espelhada no frontend).
 * A = atacar já · B = vale olhar · C = ignorar.
 */
export const CLASS_A = 70;
export const CLASS_B = 50;

export type Classe = 'A' | 'B' | 'C';

export const classOf = (score: number): Classe => (score >= CLASS_A ? 'A' : score >= CLASS_B ? 'B' : 'C');

/**
 * Nota final de ataque: média geométrica de adequação e chance de vitória.
 * Penaliza forte quando qualquer uma das duas é baixa (ótimo encaixe num job com 80 propostas não é ataque).
 */
export const attackScore = (adequacao: number, chance: number) =>
  Math.round(Math.sqrt(Math.max(0, adequacao) * Math.max(0, chance)));
