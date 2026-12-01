/**
 * Vocabulário de skills: nome canônico → apelidos. É o "esquema" do grafo de conhecimento:
 * "node.js", "nodejs" e "node" viram o mesmo nó, então jobs, provas e você passam a se conectar.
 * Skills do perfil e tags vistas nas plataformas entram no vocabulário automaticamente.
 */
export const SKILL_ALIASES: Record<string, string[]> = {
  'node': ['node.js', 'nodejs', 'node js'],
  'nestjs': ['nest.js', 'nest js'],
  'typescript': [],
  'javascript': ['js', 'ecmascript'],
  'react': ['react.js', 'reactjs'],
  'react native': [],
  'vue': ['vue.js', 'vuejs', 'nuxt'],
  'next.js': ['nextjs', 'next js'],
  'angular': ['angularjs'],
  'html/css': ['html', 'css', 'html5', 'css3', 'tailwind', 'bootstrap', 'sass'],
  'python': [],
  'django': [],
  'flask': [],
  'fastapi': [],
  'php': [],
  'laravel': [],
  'wordpress': ['elementor'],
  'woocommerce': [],
  'java': ['j2ee', 'java ee'],
  'spring boot': ['spring'],
  'kotlin': [],
  'c#': ['.net', 'dotnet', 'asp.net'],
  'go': ['golang'],
  'sql': ['banco de dados', 'database', 'sqlite'],
  'postgresql': ['postgres'],
  'mysql': ['mariadb'],
  'oracle': ['pl/sql', 'plsql'],
  'mongodb': ['mongo', 'nosql', 'nosql couch & mongo'],
  'firebase': ['firestore', 'supabase'],
  'api': ['apis', 'rest', 'restful', 'api rest', 'rest api', 'restful api', 'api development', 'api integration', 'webhook', 'webhooks', 'endpoint', 'endpoints'],
  'graphql': [],
  'integração': ['integracao', 'integrações', 'integracoes', 'integration', 'integrations', 'integrar', 'integrate'],
  'erp': ['bling', 'omie', 'totvs', 'protheus', 'sap', 'odoo', 'tiny erp'],
  'e-commerce': ['ecommerce', 'loja virtual', 'online store', 'marketplace', 'mercado livre'],
  'shopify': [],
  'vtex': [],
  'magento': ['adobe commerce'],
  'ia': ['inteligência artificial', 'inteligencia artificial', 'ai', 'artificial intelligence', 'criação & integração com ia', 'ai development'],
  'llm': ['llms', 'gpt', 'openai', 'chatgpt', 'langchain', 'langgraph', 'rag', 'claude', 'gemini', 'prompt', 'agente de ia', 'ai agent', 'ai agents', 'agentes de ia', 'nlp', 'natural language processing'],
  'chatbot': ['chatbots', 'bot', 'bots', 'assistente virtual'],
  'whatsapp': ['whatsapp api', 'evolution api', 'z-api', 'zapi'],
  'automação': ['automacao', 'automation', 'automatizar', 'automatização', 'automate', 'workflow'],
  'n8n': [],
  'zapier': ['make.com', 'integromat'],
  'web scraping': ['scraping', 'scraper', 'crawler', 'raspagem', 'extração de dados', 'data extraction'],
  'rpa': ['selenium', 'playwright', 'puppeteer'],
  'machine learning': ['aprendizado de máquina', 'scikit-learn', 'sklearn'],
  'deep learning': ['tensorflow', 'pytorch', 'redes neurais', 'neural network'],
  'visão computacional': ['computer vision', 'opencv', 'yolo', 'ocr'],
  'ciência de dados': ['data science', 'análise de dados', 'analise de dados', 'data analysis', 'pandas', 'cientista de dados'],
  'dashboard': ['dashboards', 'power bi', 'powerbi', 'metabase', 'looker', 'grafana'],
  'excel': ['planilha', 'planilhas', 'spreadsheet', 'google sheets', 'vba', 'apps script'],
  'gis': ['geoprocessamento', 'qgis', 'arcgis', 'geoespacial', 'geospatial', 'leaflet', 'mapbox', 'openlayers', 'postgis'],
  'mapas': ['google maps', 'maps api', 'mapa'],
  'mobile': ['aplicativo', 'app mobile', 'mobile app', 'mobile app development', 'app development'],
  'android': [],
  'ios': ['swift', 'iphone', 'ipad'],
  'flutter': ['dart'],
  'ionic': ['capacitor'],
  'landing page': ['landing', 'landing pages', 'página de vendas', 'pagina de vendas', 'one page', 'site institucional'],
  'desenvolvimento web': ['web development', 'web application', 'web app', 'website', 'website design', 'websites', 'desenvolvimento de sites', 'criação de sites', 'site'],
  'front-end': ['frontend', 'front end', 'frontend development'],
  'backend': ['back-end', 'back end', 'backend development'],
  'full stack': ['fullstack', 'full-stack', 'full stack development'],
  'docker': ['docker compose', 'containers'],
  'kubernetes': ['k8s'],
  'aws': ['amazon web services', 'lambda', 'ec2', 's3'],
  'azure': [],
  'gcp': ['google cloud'],
  'devops': ['ci/cd', 'github actions'],
  'kafka': ['rabbitmq', 'mensageria'],
  'microsserviços': ['microservices', 'microsserviço', 'microserviços', 'microservice'],
  'big data': ['hadoop', 'spark'],
  'sistemas especialistas': ['sistema especialista', 'expert system', 'expert systems'],
  'energia': ['energia solar', 'fotovoltaico', 'fotovoltaica', 'smart grid', 'smart grids', 'fluxo de potência', 'setor elétrico'],
  'pagamentos': ['stripe', 'mercado pago', 'pagseguro', 'gateway de pagamento', 'pix', 'asaas'],
  'crm': ['hubspot', 'salesforce', 'pipedrive', 'rd station'],
  'seo': [],
  'saas': ['saas development'],
  'ui/ux': ['figma', 'ux', 'ui design'],
};

/** Minúsculas e sem acento: "Integração" e "integracao" casam. */
export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

export class SkillVocabulary {
  /** termo normalizado → skill canônica */
  private readonly terms = new Map<string, string>();
  private compiled: { term: string; skill: string; re: RegExp }[] | null = null;

  constructor(extra: string[] = []) {
    for (const [skill, aliases] of Object.entries(SKILL_ALIASES)) {
      this.add(skill, skill);
      for (const a of aliases) this.add(a, skill);
    }
    for (const e of extra) this.add(e, this.canonical(e));
  }

  private add(term: string, skill: string) {
    const t = norm(term);
    if (t.length < 2 || this.terms.has(t)) return;
    this.terms.set(t, skill);
    this.compiled = null;
  }

  /** Nome canônico de um termo (tag de plataforma, skill do perfil); desconhecidos viram skill própria. */
  canonical(term: string): string {
    return this.terms.get(norm(term)) ?? term.trim().toLowerCase();
  }

  /** Skills canônicas citadas num texto livre (título, descrição, página do job). */
  extract(text: string): string[] {
    if (!text) return [];
    const t = norm(text);
    if (!this.compiled) {
      this.compiled = [...this.terms.entries()].map(([term, skill]) => ({
        term, skill, re: new RegExp(`(?<![a-z0-9])${escape(term)}(?![a-z0-9])`),
      }));
    }
    const found = new Set<string>();
    for (const c of this.compiled) if (!found.has(c.skill) && t.includes(c.term) && c.re.test(t)) found.add(c.skill);
    return [...found];
  }
}
