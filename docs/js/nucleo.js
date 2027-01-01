// Regras puras do catálogo (sem DOM), testadas em testes/nucleo.test.mjs.

export const normalizar = (t) =>
  String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Acha o município pelo nome digitado, com ou sem acento e com ou sem a UF no fim: "Gurupi (TO)", "gurupi - to".
export function acharMunicipio(municipios, sigla, texto) {
  const nome = normalizar(texto).replace(new RegExp(`[\\s,(/-]+${sigla.toLowerCase()}\\)?$`), '');
  return municipios.find((m) => m[2] === sigla && normalizar(m[1]) === nome) ?? null;
}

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
//  'folhas'    a camada é dividida em folhas; só interessam as que cobrem o recorte
//  'pasta'     o órgão separa os arquivos por município
//  'carta'     o órgão publica uma página com os arquivos de cada município
//  'vazio'     o órgão ainda não mapeou o lugar; o arquivo viria sem nada
//  'escolher'  falta escolher o lugar para saber o que baixar
//  'portal'    o download só acontece no site do órgão
//  'inteiro'   só existe o arquivo completo; o recorte fica para o SIG
//  'estado'    a camada é estadual e o estado escolhido é o dela
//  'fora'      a camada é de outro estado
// `cobertura` lista os municípios que o órgão já mapeou, pelo código do IBGE (data/sgb.json).
const coberto = ({ cobertura }, { uf, municipio }) =>
  (municipio ? municipio.codigo in cobertura : Object.keys(cobertura).some((c) => c.startsWith(uf.codigo)));

export function modoRecorte(camada, recorte) {
  if (camada.suspensa) return 'suspensa';
  if (camada.folhas) return recorte?.uf ? 'folhas' : 'escolher';
  if (camada.pasta) return recorte?.municipio ? 'pasta' : 'escolher';
  if (camada.cartas && !recorte?.municipio) return 'escolher';
  if (camada.cobertura && recorte?.uf && !coberto(camada, recorte)) return 'vazio';
  if (camada.cartas) return 'carta';
  if (camada.portal && !camada.estado) return 'portal';
  if (!recorte?.uf) return camada.ogc?.exigeUF ? 'escolher' : 'brasil';
  if (camada.estado && camada.estado !== recorte.uf.sigla) return 'fora';
  if (camada.portal) return 'portal';
  if (camada.estado && !recorte.municipio) return 'estado';
  if (camada.wcs) return 'retangulo';
  if (camada.ogc) {
    const { uf, municipio, sempreUF } = camada.ogc;
    return (recorte.municipio && !sempreUF ? municipio : uf) ? 'atributo' : 'retangulo';
  }
  if (camada.arquivos?.some((a) => a.url.includes('{UF}'))) return 'arquivo';
  return 'inteiro';
}

// Camadas com uma tabela por ano (`ogc.anos`): devolve a camada do ano pedido ou, sem ele, a do ano atual.
// Na virada, o órgão esvazia a tabela do ano atual e demora a publicar a do ano que fechou. Enquanto falta
// uma no meio, o padrão é o último ano publicado.
export function comAno(camada, ano = null, hoje = new Date()) {
  const anos = camada.ogc?.anos;
  if (!anos) return camada;
  const atual = hoje.getFullYear();
  const valido = (ano >= anos.de && ano <= anos.ate) || Number(ano) === atual;
  const n = valido ? Number(ano) : anos.ate < atual - 1 ? anos.ate : atual;
  const passado = n === atual ? null : n;
  return {
    ...camada, ano: n, nome: `${camada.nome}, ${n}`,
    // Sem o período, o INPE desenha no mapa só o último dia do ano.
    ogc: { ...camada.ogc, camada: camada.ogc.camada.replace('{ANO}', passado ?? 'ano_atual'), tempo: `${n}-01-01/${n}-12-31`, emCurso: n === atual },
  };
}

export function filtroCQL(ogc, { uf, municipio }, cobertura) {
  // Serviços sem o código do IBGE: filtra pelo nome, com a grafia que o órgão usa.
  if (municipio && ogc.municipio?.modo === 'nome') {
    const nomes = cobertura[municipio.codigo].map((n) => `'${n.replaceAll("'", "''")}'`);
    return `${ogc.uf.campo}='${uf.sigla}' AND ${ogc.municipio.campo} IN (${nomes})`;
  }
  if (municipio && ogc.municipio) return `${ogc.municipio.campo}='${municipio.codigo}'`;
  const { campo, modo } = ogc.uf;
  if (modo === 'contem') return `${campo} LIKE '%${uf.sigla}%'`;
  if (modo === 'codigo') return `${campo}='${uf.codigo}'`;
  // O PRODES Cerrado grava "TOCANTINS" em quase todos os polígonos e "TO" em alguns.
  if (modo === 'nome_ou_sigla') return `${campo} IN ('${uf.nome.toUpperCase()}','${uf.sigla}')`;
  return `${campo}='${uf.sigla}'`;
}

// Folhas do Topodata: 1° de latitude por 1,5° de longitude, com o nome do canto noroeste (10S495 = 10° S, 49,5° O).
export function folhasDoRecorte({ uf, municipio }, existentes) {
  const [x1, y1, x2, y2] = (municipio ?? uf).bbox;
  return existentes.filter((id) => {
    const norte = Number(id.slice(0, 2)) * (id[2] === 'N' ? 1 : -1);
    const oeste = -(Number(id.slice(3, 5)) + (id[5] === '5' ? 0.5 : 0));
    return oeste < x2 && oeste + 1.5 > x1 && norte > y1 && norte - 1 < y2;
  });
}

export const urlFolha = (id, produto) =>
  `https://data.inpe.br/bdc/data/topodata/v001/${id.slice(0, 3)}/${id.slice(3)}/${id}${produto}.tif`;

export const urlCarta = ({ cobertura }, { codigo }) => `https://rigeo.sgb.gov.br/handle/doc/${cobertura[codigo]}`;

// Nome da pasta do município na FBDS, ou null se ela não mapeou o município.
export function nomePasta({ codigo, nome }, { nomes, faltam }) {
  if (faltam.includes(codigo)) return null;
  return nomes[codigo] ?? nome.normalize('NFD').replace(/[\u0300-\u036f']/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
}

export const FORMATOS = {
  shp: { rotulo: 'Shapefile', saida: 'SHAPE-ZIP', ext: 'zip' },
  geojson: { rotulo: 'GeoJSON', saida: 'application/json', ext: 'geojson' },
  kml: { rotulo: 'KML', saida: 'application/vnd.google-earth.kml+xml', ext: 'kml' },
  csv: { rotulo: 'CSV', saida: 'csv', ext: 'csv' },
};

// Nome do arquivo baixado: a camada, o ano e o lugar que de fato vem nele.
export function nomeArquivo(camada, recorte = null, ext = 'zip', parte = null) {
  const modo = modoRecorte(camada, recorte);
  const { uf, municipio } = recorte ?? {};
  const recorta = modo === 'retangulo' || modo === 'atributo';
  const soUF = modo === 'atributo' && (camada.ogc.sempreUF || !camada.ogc.municipio);
  const lugar = !recorta ? (camada.estado ? 'estado-inteiro' : 'brasil')
    : municipio && !soUF ? `${municipio.nome} ${uf.sigla}` : uf.sigla;
  const slug = (t) => normalizar(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return [camada.id, camada.ogc?.anos && camada.ano, slug(lugar), parte !== null && `parte-${parte + 1}`]
    .filter(Boolean).join('_') + `.${ext}`;
}

function comRecorte(p, camada, recorte) {
  const modo = modoRecorte(camada, recorte);
  if (modo === 'atributo') p.set('CQL_FILTER', filtroCQL(camada.ogc, recorte, camada.cobertura));
  if (modo === 'retangulo') p.set('bbox', (recorte.municipio ?? recorte.uf).bbox.join(','));
  return `${camada.ogc.base}?${p}`;
}

// `parte` (a partir de 0) pagina camadas de servidores que limitam o número de feições por arquivo.
export function urlWFS(camada, formato = 'shp', recorte = null, parte = null) {
  const p = new URLSearchParams({
    service: 'WFS', version: '1.0.0', request: 'GetFeature',
    typeName: camada.ogc.camada, outputFormat: FORMATOS[formato].saida,
  });
  p.set('format_options', `filename:${nomeArquivo(camada, recorte, FORMATOS[formato].ext, parte)}`);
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

// Raster de GeoServer (WCS): o servidor recorta a imagem pelo retângulo do município.
export function urlWCS({ wcs }, recorte = null) {
  const p = new URLSearchParams({
    service: 'WCS', version: '2.0.1', request: 'GetCoverage', coverageId: wcs.camada, format: 'image/geotiff',
  });
  if (recorte?.municipio) {
    const [x1, y1, x2, y2] = recorte.municipio.bbox;
    p.append('subset', `Long(${x1},${x2})`);
    p.append('subset', `Lat(${y1},${y2})`);
  }
  return `${wcs.base}?${p}`;
}

// Lista de downloads da camada, já com o recorte aplicado.
export function downloads(camada, recorte = null) {
  if (camada.wcs) return [{ rotulo: 'GeoTIFF', url: urlWCS(camada, recorte) }];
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
