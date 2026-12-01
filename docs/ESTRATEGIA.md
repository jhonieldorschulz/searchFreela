# Estratégia: conquistar clientes em plataformas de freelance

> "Todo guerreiro vitorioso vence primeiro e depois vai à guerra; o derrotado vai à guerra e depois procura vencer." — Sun Tzu

Este documento é a doutrina que os agentes do searchFreela seguem e a rotina que o sistema foi desenhado para sustentar.

## A verdade sobre os números

- Em plataformas abertas, a taxa média de contratação de propostas "frias" fica entre **2% e 10%**. Conta nova, sem avaliações, fica na ponta de baixo.
- Mandar mais propostas genéricas não resolve: as plataformas e os clientes filtram por relevância e reputação.
- O que muda o jogo é **escolher só batalhas ganháveis** e chegar **primeiro** com uma proposta que **prova** competência.

Metas realistas que o painel acompanha (aba Pipeline):

| Fase | Período | Meta |
|---|---|---|
| Cabeça de ponte | semanas 1–4 | 5 propostas/dia classe A · **taxa de resposta ≥ 20%** · 1–3 primeiros contratos pequenos |
| Reputação | meses 2–3 | 3–5 avaliações 5★ · resposta ≥ 35% · contratação ≥ 15% |
| Domínio do terreno | mês 4+ | perfil com prova social no nicho · **resposta ≥ 50% e contratação 20–30% na classe A** · preço acima da média |

50% de vitória em tudo que se tenta não existe. 50% de **resposta** nas batalhas bem escolhidas existe, e é daí que vêm os contratos.

## Os sete princípios, traduzidos em funcionalidades

### 1. Conhece a ti mesmo → Arsenal
Seu diferencial não é "desenvolvedor full stack" (milhares). É: **mestre em engenharia, professor de IA, mais de 10 anos com integrações ERP/e-commerce, GIS, energia e sistemas especialistas**.
Posicionamento sugerido: **"IA aplicada e integrações que funcionam em produção"**.

- Cadastre na aba **Arsenal → Provas** cada trabalho real: problema, o que construiu, resultado (com número, se houver) e link de prova. Use o **Entrevistador** para transformar lembranças soltas em estudo de caso.
- Os agentes **só podem citar o que está no Arsenal**. O crítico marca qualquer experiência inventada e a remove.
- O portfólio público (`/api/portfolio.html`, versão EN com `?lang=en`) é gerado dali. Publique-o (GitHub Pages, Netlify) e coloque o link no perfil.

### 2. Conhece o inimigo → Batedor + Estrategista
Para cada job, o batedor abre a página e o estrategista avalia: nº de propostas, idade do anúncio, sinais do cliente (pagamento verificado, gasto, avaliações), orçamento realista, requisitos não escritos.
A nota final é **adequação × chance de vitória** (média geométrica): ótimo encaixe num job com 180 propostas não é classe A.
Mesmo sem IA, a nota por palavras-chave já penaliza jobs com mais de 25 e 50 propostas.

### 3. Escolhe o terreno → Lacunas
Concentre-se onde há pouca concorrência qualificada: integrações com ERP, APIs, automação e scraping, LLM/chatbots, GIS/mapas, energia.
A aba **Arsenal → Lacunas** cruza o que os jobs bons pedem com o que você prova. Prioridade:
1. **"Você sabe, mas não prova"**: cadastre um trabalho real que usou aquilo (é a alavanca mais barata).
2. Só depois, se uma habilidade "fora do perfil" aparecer muito e for vizinha do que você já faz, construa um mini-projeto demonstrável.

### 4. A velocidade é a essência da guerra → Coleta rápida + ataque automático
- Freelas são coletados a cada **20 minutos** (`COLLECT_FREELA_CRON`); o resto, a cada 3 horas.
- Os melhores jobs novos (classe A) já chegam com análise e **duas propostas revisadas** (`AUTO_ATTACK_MAX` por coleta).
- O alerta no Telegram diz "✍ proposta pronta". Você revisa e envia em minutos, entre os primeiros.

### 5. Vence primeiro, depois vai à guerra → Classe A e meta diária
- Só ataque classe A (nota ≥ 70). Classe B só quando a fila A estiver vazia.
- Meta diária configurável (padrão 5). Qualidade concentrada vale mais que volume.
- O estrategista pode recomendar **não atacar**; você pode forçar, mas saiba o porquê.

### 6. Cabeça de ponte → Auditor de perfil e serviços produtizados
Sem avaliações, a primeira vitória é a mais difícil. Táticas:
- Jobs pequenos, de escopo fechado e entrega rápida, com preço competitivo (nunca aviltante). Avaliação 5★ vale mais que o valor do primeiro contrato.
- **Arsenal → Perfil → Auditor** gera título, bio, skills e **serviços produtizados** por plataforma (Workana, 99Freelas em PT; Upwork e Freelancer em EN).
- Complete 100% do perfil, faça os testes de habilidade das plataformas e mantenha tempo de resposta baixo.

### 7. Espiões → Funil, eventos e retrospectiva
Registre tudo no painel lateral de cada job: visualizou, respondeu, entrevista, ganho, perdido. Isso alimenta:
- O funil por plataforma e por variante A/B (aba Pipeline);
- A **retrospectiva semanal**, que aponta o que funciona e propõe ajustes;
- Os exemplos que o redator usa: propostas que geraram resposta viram referência para as próximas.

## Rotina diária (≈20 min)

1. **Telegram, 8h**: o digest diz quantas propostas estão prontas, quantos jobs A esperam decisão e quais follow-ups vencem hoje.
2. **Aba Hoje → Prontas**: abra cada uma, ajuste o texto se quiser, **📋 Copiar e abrir o job**, cole na plataforma, envie e clique **✓ Já enviei esta**.
3. **Fila de decisão**: `J`/`K` para navegar, `A` para atacar, `X` para descartar.
4. **Follow-ups**: gere a mensagem no painel lateral, envie e registre.
5. **Sexta-feira**: aba Pipeline → **Gerar retrospectiva** e aplique um ajuste por semana.

## Regras que não se quebram

- **O envio é sempre humano.** Workana, 99Freelas e Upwork proíbem automação de propostas e banem contas. O sistema prepara; você envia.
- **Nada inventado.** Experiência, número ou cliente que não estejam no Arsenal não entram na proposta.
- **Sem troca de contato antes da contratação** nas plataformas que proíbem (Workana, 99Freelas).
- Upwork não é coletado (exige login, e scraping viola os termos). Use o campo **Colar vaga** com o link ou o texto do job.
