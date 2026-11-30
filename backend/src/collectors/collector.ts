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
}
