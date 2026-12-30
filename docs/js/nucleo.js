// Regras puras do catálogo (sem DOM), testadas em testes/nucleo.test.mjs.

export const normalizar = (t) =>
  String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export function buscar(camadas, { texto = '', tema = '' } = {}, fontes = {}) {
  const termos = normalizar(texto).split(/\s+/).filter(Boolean);
  return camadas.filter((c) => {
    if (tema && c.tema !== tema) return false;
    if (!termos.length) return true;
    const f = fontes[c.fonte] ?? {};
    const alvo = normalizar([c.nome, c.descricao, f.sigla, f.nome, ...(c.tags ?? [])].join(' '));
    return termos.every((t) => alvo.includes(t));
  });
}

// Como o recorte escolhido se aplica a uma camada:
//  'brasil'    nenhum recorte pedido
//  'atributo'  o serviço filtra pelo campo de UF ou de município, com precisão
//  'arquivo'   o órgão publica um arquivo por UF
//  'retangulo' o serviço devolve as feições que tocam o retângulo do território
//  'suspensa'  o serviço do órgão está fora do ar; não há o que baixar
//  'portal'    o download só acontece no site do órgão
//  'inteiro'   só existe o arquivo completo; o recorte fica para o SIG
//  'estado'    a camada é estadual e o estado escolhido é o dela
//  'fora'      a camada é de outro estado
export function modoRecorte(camada, recorte) {
  if (camada.suspensa) return 'suspensa';
  if (camada.portal && !camada.estado) return 'portal';
  if (!recorte?.uf) return 'brasil';
  if (camada.estado && camada.estado !== recorte.uf.sigla) return 'fora';
  if (camada.portal) return 'portal';
  if (camada.estado && !recorte.municipio) return 'estado';
  if (camada.ogc) {
    const { uf, municipio, sempreUF } = camada.ogc;
    return (recorte.municipio && !sempreUF ? municipio : uf) ? 'atributo' : 'retangulo';
  }
  if (camada.arquivos?.some((a) => a.url.includes('{UF}'))) return 'arquivo';
  return 'inteiro';
}

// Camadas com uma tabela por ano (`ogc.anos`): devolve a camada do ano pedido ou, sem ele, a do ano atual.
export function comAno(camada, ano = null, hoje = new Date()) {
  const anos = camada.ogc?.anos;
  if (!anos) return camada;
  const passado = ano >= anos.de && ano <= anos.ate ? Number(ano) : null;
  const n = passado ?? hoje.getFullYear();
  return {
    ...camada, ano: n, nome: `${camada.nome}, ${n}`,
    // Sem o período, o INPE desenha no mapa só o último dia do ano.
    ogc: { ...camada.ogc, camada: camada.ogc.camada.replace('{ANO}', passado ?? 'ano_atual'), tempo: `${n}-01-01/${n}-12-31` },
  };
}

export function filtroCQL(ogc, { uf, municipio }) {
  if (municipio && ogc.municipio) return `${ogc.municipio.campo}='${municipio.codigo}'`;
  const { campo, modo } = ogc.uf;
  if (modo === 'contem') return `${campo} LIKE '%${uf.sigla}%'`;
  if (modo === 'codigo') return `${campo}='${uf.codigo}'`;
  // O PRODES Cerrado grava "TOCANTINS" em quase todos os polígonos e "TO" em alguns.
  if (modo === 'nome_ou_sigla') return `${campo} IN ('${uf.nome.toUpperCase()}','${uf.sigla}')`;
  return `${campo}='${uf.sigla}'`;
}

export const FORMATOS = {
  shp: { rotulo: 'Shapefile', saida: 'SHAPE-ZIP' },
  geojson: { rotulo: 'GeoJSON', saida: 'application/json' },
  kml: { rotulo: 'KML', saida: 'application/vnd.google-earth.kml+xml' },
  csv: { rotulo: 'CSV', saida: 'csv' },
};

function comRecorte(p, camada, recorte) {
  const modo = modoRecorte(camada, recorte);
  if (modo === 'atributo') p.set('CQL_FILTER', filtroCQL(camada.ogc, recorte));
  if (modo === 'retangulo') p.set('bbox', (recorte.municipio ?? recorte.uf).bbox.join(','));
  return `${camada.ogc.base}?${p}`;
}

// `parte` (a partir de 0) pagina camadas de servidores que limitam o número de feições por arquivo.
export function urlWFS(camada, formato = 'shp', recorte = null, parte = null) {
  const p = new URLSearchParams({
    service: 'WFS', version: '1.0.0', request: 'GetFeature',
    typeName: camada.ogc.camada, outputFormat: FORMATOS[formato].saida,
  });
  if (camada.ogc.campos) p.set('propertyName', camada.ogc.campos.join(','));
  if (parte !== null) {
    p.set('maxFeatures', camada.ogc.limite);
    p.set('startIndex', parte * camada.ogc.limite);
    p.set('sortBy', camada.ogc.ordem);
  }
  return comRecorte(p, camada, recorte);
}

export function urlContagem(camada, recorte = null) {
  const p = new URLSearchParams({ service: 'WFS', version: '1.1.0', request: 'GetFeature', typeName: camada.ogc.camada, resultType: 'hits' });
  return comRecorte(p, camada, recorte).replace(/(bbox=[^&]+)/, '$1%2CEPSG%3A4674'); // sem o SRC, a versão 1.1.0 inverte os eixos
}

// Downloads de uma camada com limite, sabendo quantas feições existem no recorte.
export function downloadsEmPartes(camada, recorte, total) {
  const n = Math.ceil(total / camada.ogc.limite);
  if (n <= 1) return downloads(camada, recorte);
  return Array.from({ length: n }, (_, i) => ({ rotulo: `Parte ${i + 1} de ${n}`, url: urlWFS(camada, 'shp', recorte, i) }));
}

// Lista de downloads da camada, já com o recorte aplicado.
export function downloads(camada, recorte = null) {
  if (camada.ogc) {
    return (camada.ogc.formatos ?? Object.keys(FORMATOS)).map((f) => ({
      rotulo: FORMATOS[f].rotulo, url: urlWFS(camada, f, recorte),
    }));
  }
  const porUF = (camada.arquivos ?? []).filter((a) => a.url.includes('{UF}'));
  const fixos = (camada.arquivos ?? []).filter((a) => !a.url.includes('{UF}'));
  if (recorte?.uf && porUF.length) {
    return porUF.map((a) => ({
      rotulo: a.rotulo.replace('{UF}', recorte.uf.sigla),
      url: a.url.replaceAll('{UF}', recorte.uf.sigla),
    }));
  }
  return fixos.map(({ rotulo, url }) => ({ rotulo, url }));
}

const MESES = ['jan.', 'fev.', 'mar.', 'abr.', 'maio', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.'];

// Referência no padrão da ABNT NBR 6023 para documento cartográfico em meio eletrônico.
export function referencia(camada, fonte, hoje = new Date()) {
  const detalhes = [camada.escala && `Escala ${camada.escala}`, camada.resolucao && `Resolução ${camada.resolucao}`, `Formato ${camada.formato ?? 'shapefile'}`].filter(Boolean).join('. ');
  const acesso = `${hoje.getDate()} ${MESES[hoje.getMonth()]} ${hoje.getFullYear()}`;
  return `${fonte.nome.toUpperCase()} (${fonte.sigla}). ${camada.nome}. ${fonte.local}: ${fonte.sigla}, ` +
    `${camada.ano ?? '[s. d.]'}. ${detalhes}. Disponível em: ${camada.pagina}. Acesso em: ${acesso}.`;
}
