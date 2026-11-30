import { readConfig } from '../common/config';

export interface Profile {
  nome: string;
  resumo: string;
  skills: { fortes: string[]; medias: string[]; dominio: string[] };
  palavrasNegativas: string[];
  preferencias: { contrato: string[]; remoto: boolean; valorMinimoHoraBRL?: number };
  projetos: { nome: string; descricao: string; palavrasChave: string[] }[];
}

export const loadProfile = (): Profile =>
  readConfig<Profile>('profile.json', {
    nome: '',
    resumo: '',
    skills: { fortes: [], medias: [], dominio: [] },
    palavrasNegativas: [],
    preferencias: { contrato: [], remoto: true },
    projetos: [],
  });
