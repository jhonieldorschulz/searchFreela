import { Injectable, OnModuleInit } from '@nestjs/common';
import { WorkRepo } from '../db/work.repo';
import { Profile, loadProfile } from './profile';

/** Campos extras do perfil usados pelos agentes (posicionamento e links). */
export interface ProfileExtras {
  posicionamento?: string;
  links?: { label: string; url: string }[];
  metaDiaria?: number;
  valorHoraUSD?: number;
}
export type FullProfile = Profile & ProfileExtras;

/**
 * Perfil editável pela interface. config/profile.json é a semente; edições ficam no banco
 * (no Docker a pasta config/ é montada só para leitura).
 */
@Injectable()
export class ProfileService implements OnModuleInit {
  constructor(private readonly repo: WorkRepo) {}

  onModuleInit() {
    this.seedEvidence();
  }

  get(): FullProfile {
    return { ...loadProfile(), ...(this.repo.getKv<FullProfile>('profile') ?? {}) };
  }

  save(p: Partial<FullProfile>): FullProfile {
    const merged = { ...this.get(), ...p };
    this.repo.setKv('profile', merged);
    return merged;
  }

  /** Na primeira execução, copia os projetos do profile.json para o Arsenal. */
  private seedEvidence() {
    if (this.repo.getKv<boolean>('evidence_seeded')) return;
    if (!this.repo.listEvidence().length) {
      for (const pr of loadProfile().projetos) {
        this.repo.createEvidence({ title: pr.nome, type: 'projeto', solution: pr.descricao, stack: pr.palavrasChave.slice(0, 8) });
      }
    }
    this.repo.setKv('evidence_seeded', true);
  }
}
