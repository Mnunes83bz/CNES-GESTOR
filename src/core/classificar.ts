import { AC, type Categoria, type Config } from '../config/padrao';
import { codigoInicial, norm, vazio } from './normalizar';

/** Categoria pelo CBO: o código completo (6) cadastrado vence a família (4 primeiros). */
export function categoriaCbo(codigo: string, cfg: Config): Categoria {
  return cfg.cbo[codigo] ?? cfg.cbo[codigo.slice(0, 4)] ?? 'OUTRO';
}

/**
 * Sigla da equipe. O código numérico do tipo de equipe decide primeiro;
 * o texto só é usado quando não há código. Assim "74 - EAPP ... ATENCAO PRIMARIA"
 * nunca vira EAP, e "75 - EMAESM ... MULTIPROFISSIONAL" nunca vira EMULTI.
 */
export function siglaEquipe(tipoEquipe: unknown, nomeEquipe: unknown, cfg: Config): string {
  if (norm(tipoEquipe).includes('sem equipe') || (vazio(tipoEquipe) && vazio(nomeEquipe))) return 'SEM EQUIPE';
  const cod = codigoInicial(tipoEquipe);
  if (cod) {
    const porCodigo = cfg.tiposEquipe[cod] ?? cfg.tiposEquipe[cod.padStart(2, '0')];
    return porCodigo ?? AC;
  }
  // Sem código: procura a sigla como palavra inteira, da mais específica para a mais genérica.
  const t = ' ' + norm(`${tipoEquipe ?? ''} ${nomeEquipe ?? ''}`).replace(/[^a-z0-9]+/g, ' ') + ' ';
  const ordem: [string, string[]][] = [
    ['EAPP', ['eapp', 'prisional']], ['EMAESM', ['emaesm']], ['EMULTI', ['emulti']],
    ['ECR', ['ecr', 'consultorio na rua', 'consultorios na rua']], ['ESB', ['esb', 'saude bucal']],
    ['EAP', ['eap']], ['ESF', ['esf', 'saude da familia']],
  ];
  for (const [sigla, termos] of ordem) if (termos.some((w) => t.includes(` ${w} `))) return sigla;
  return vazio(nomeEquipe) ? 'SEM EQUIPE' : AC;
}

/** Vínculo pelo código de 6 dígitos do CNES; o prefixo mais longo cadastrado vence. */
export function tipoVinculo(v: unknown, cfg: Config): string {
  const cod = codigoInicial(v);
  if (!cod) return AC;
  for (let n = cod.length; n >= 2; n--) {
    const r = cfg.vinculos[cod.slice(0, n)];
    if (r !== undefined) return r;
  }
  return AC;
}

/** Natureza jurídica. Texto não reconhecido fica À CLASSIFICAR (não cai em PRIVADO). */
export function naturezaJuridica(v: unknown): string {
  const n = norm(v);
  if (!n) return AC;
  const cod = codigoInicial(v);
  if (cod.length === 4) return ({ '1': 'PÚBLICO', '2': 'PRIVADO', '3': 'SEM FINS LUCRATIVOS', '4': 'PRIVADO' } as Record<string, string>)[cod[0]] ?? AC;
  if (n.includes('sem fins')) return 'SEM FINS LUCRATIVOS';
  if (/\bpublic[oa]\b|administracao publica/.test(n)) return 'PÚBLICO';
  if (/\bprivad[oa]\b|empresari|ltda|sociedade/.test(n)) return 'PRIVADO';
  return AC;
}

// ---- Tipo de unidade (mesma lógica em camadas da v28) ----

function evidenciaTipo(texto: unknown): string {
  const n = norm(texto);
  if (!n) return '';
  const p = (w: string) => new RegExp(`\\b${w}\\b`).test(n);
  if (n.includes('prisional') || n.includes('penitenciaria') || n.includes('presidio')) return 'PRISIONAL';
  if (p('aasm') || p('caps') || n.includes('atencao psicossocial') || n.includes('saude mental')) return 'AASM';
  if (p('policlinica') || p('pol')) return 'POL';
  if (p('mmf') || n.includes('medico de familia')) return 'MMF';
  if (p('cais')) return 'CAIS';
  if (p('ubs') || n.includes('unidade basica') || n.includes('centro de saude') || n.includes('unidade de saude da familia') || n.includes('posto de saude') || n.includes('atencao basica') || n.includes('atencao primaria')) return 'UBS';
  if (['hospital', 'maternidade', 'laboratorio', 'upa', 'pronto socorro', 'clinica especializada', 'hemocentro', 'unidade movel'].some((w) => n.includes(w))) return 'OUTROS';
  return '';
}

/** Tipo pelo nome cadastrado na Regional_TAB (regra da v28). */
export function tipoPorNome(nome: string): string {
  const n = norm(nome);
  const p = (w: string) => new RegExp(`\\b${w}\\b`).test(n);
  if (p('aasm')) return 'AASM';
  if (p('ubs') || n.includes('unidade basica de saude')) return 'UBS';
  if (p('policlinica') || p('pol')) return 'POL';
  if (p('mmf')) return 'MMF';
  if (p('cais')) return 'CAIS';
  if (p('prisional') || p('penitenciaria') || p('presidio')) return 'PRISIONAL';
  return 'OUTROS';
}

export interface ClassificacaoUnidade { tipo: string; fonte: string; confianca: string; motivo: string }

const EQUIPE_PARA_TIPO: Record<string, string> = { EAPP: 'PRISIONAL', EMAESM: 'AASM', ESF: 'UBS', EAP: 'UBS' };

export function tipoUnidade(d: {
  tipoTabela?: string; nome: string; tipoOficial: string; subtipo: string; atendimento: string; nivel: string; equipes: string[];
}): ClassificacaoUnidade {
  if (d.tipoTabela) return { tipo: d.tipoTabela, fonte: 'Regional_TAB', confianca: 'ALTA', motivo: 'Classificação manual existente preservada' };
  const ev: { fonte: string; tipo: string }[] = [];
  const add = (fonte: string, tipo: string) => { if (tipo) ev.push({ fonte, tipo }); };
  add('Tipo oficial', evidenciaTipo(d.tipoOficial));
  add('Subtipo oficial', evidenciaTipo(d.subtipo));
  add('Atendimento prestado', evidenciaTipo(d.atendimento));
  add('Nível de atenção', evidenciaTipo(d.nivel));
  // As equipes só servem de evidência quando os campos oficiais não dizem nada:
  // uma eMAESM dentro de uma policlínica não transforma a policlínica em AASM.
  if (!ev.length) for (const eq of d.equipes) add('Equipe ' + eq, EQUIPE_PARA_TIPO[eq] ?? '');
  const tipos = [...new Set(ev.map((e) => e.tipo))];
  const lista = ev.map((e) => `${e.fonte} → ${e.tipo}`).join('; ');
  if (tipos.length > 1) return { tipo: AC, fonte: ev.map((e) => e.fonte).join(' + '), confianca: '—', motivo: 'Evidências divergentes: ' + lista };
  if (tipos.length === 1) {
    const oficial = ev.some((e) => e.fonte.endsWith('oficial'));
    return { tipo: tipos[0], fonte: ev.map((e) => e.fonte).join(' + '), confianca: oficial || ev.length > 1 ? 'ALTA' : 'MÉDIA', motivo: 'Evidências concordantes: ' + lista };
  }
  const nome = evidenciaTipo(d.nome);
  if (nome) return { tipo: nome, fonte: 'Nome da unidade', confianca: 'BAIXA', motivo: 'Classificação baseada somente no nome fantasia' };
  return { tipo: AC, fonte: 'Sem evidência', confianca: '—', motivo: 'Nenhuma evidência suficiente encontrada' };
}
