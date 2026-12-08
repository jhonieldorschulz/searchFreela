import { ItemKind, RawItem } from '../common/types';

export interface Collector {
  id: string;
  name: string;
  kind: ItemKind;
  /** URL que o painel mostra como "abrir fonte". */
  homepage: string;
  /** Explica o método de coleta (API, RSS, HTML...). */
  method: string;
  enabled: boolean;
  /** Motivo quando desativado. */
  disabledReason?: string;
  collect(): Promise<RawItem[]>;
  /**
   * Coleta assistida: para sites que barram robôs (Cloudflare), você abre a listagem no seu navegador e o favorito
   * "Enviar ao searchFreela" entrega a página; o mesmo parser extrai os jobs. Nada de contornar a proteção.
   */
  assisted?: {
    /** Hosts aceitos na importação (ex.: www.workana.com). */
    hosts: string[];
    /** Páginas de listagem para você abrir e enviar. */
    urls: string[];
    parse(html: string): RawItem[];
  };
}
