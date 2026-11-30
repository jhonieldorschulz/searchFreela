import { Injectable, Logger } from '@nestjs/common';
import { env } from '../common/config';
import { Item } from '../common/types';

const KIND_LABEL = { freela: '💼 Freela', vaga: '🧑‍💻 Vaga', edital: '📄 Edital' } as const;

/** Alertas via Telegram (opcional). Sem token configurado, apenas registra no log. */
@Injectable()
export class AlertService {
  private readonly log = new Logger(AlertService.name);

  get minScore() {
    return Number(env('ALERT_MIN_SCORE', '70'));
  }

  format(items: Item[]): string {
    const lines = items.slice(0, 15).map((i) => {
      const nota = i.llmScore ?? i.score;
      const extra = [i.budget, i.deadline ? `prazo ${i.deadline.slice(0, 10)}` : ''].filter(Boolean).join(' · ');
      return `${KIND_LABEL[i.kind]} [${nota}] ${i.title} — ${i.sourceName}${extra ? ` (${extra})` : ''}\n${i.url}`;
    });
    const more = items.length > 15 ? `\n…e mais ${items.length - 15} no painel.` : '';
    return `searchFreela: ${items.length} oportunidade(s) compatível(is)\n\n${lines.join('\n\n')}${more}`;
  }

  async send(items: Item[]): Promise<boolean> {
    if (!items.length) return false;
    const token = env('TELEGRAM_BOT_TOKEN');
    const chat = env('TELEGRAM_CHAT_ID');
    const text = this.format(items);
    if (!token || !chat) {
      this.log.log(`(alerta sem Telegram configurado)\n${text}`);
      return false;
    }
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return true;
    } catch (e) {
      this.log.warn(`Falha ao enviar alerta no Telegram: ${(e as Error).message}`);
      return false;
    }
  }
}
