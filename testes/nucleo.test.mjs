import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { acharMunicipio, comAno, nomeArquivo, buscar, downloads, downloadsEmPartes, folhasDoRecorte, nomePasta, urlContagem, urlCarta, urlFolha, urlWCS, modoRecorte, referencia, urlWFS } from '../docs/js/nucleo.js';

const TO = { sigla: 'TO', codigo: '17', nome: 'Tocantins', bbox: [-50.8, -13.5, -45.7, -5.1] };
const palmas = { codigo: '1721000', nome: 'Palmas', bbox: [-48.5, -10.5, -47.8, -9.9] };
const ti = { nome: 'Terras Indígenas', tema: 'a', fonte: 'x', ogc: { base: 'https://g/ows', camada: 'F:ti', uf: { campo: 'uf_sigla', modo: 'contem' } } };
const semUF = { ...ti, ogc: { base: 'https://g/ows', camada: 'F:v' } };
const porUF = { nome: 'Mineração', arquivos: [{ rotulo: 'BR', url: 'https://a/BRASIL.zip' }, { rotulo: '{UF}', url: 'https://a/{UF}.zip' }] };
const param = (u, k) => new URL(u).searchParams.get(k);

test('busca ignora acento e exige todos os termos', () => {
  assert.equal(buscar([ti], { texto: 'INDIGENA terras' }).length, 1);
  assert.equal(buscar([ti], { texto: 'indigenas solo' }).length, 0);
  assert.equal(buscar([ti], { tema: 'b' }).length, 0);
});

test('UF usa atributo quando existe; município usa retângulo', () => {
  assert.equal(param(urlWFS(ti, 'shp', { uf: TO }), 'CQL_FILTER'), "uf_sigla LIKE '%TO%'");
  assert.equal(param(urlWFS(semUF, 'shp', { uf: TO }), 'bbox'), '-50.8,-13.5,-45.7,-5.1');
  const m = urlWFS(ti, 'shp', { uf: TO, municipio: palmas });
  assert.equal(param(m, 'bbox'), '-48.5,-10.5,-47.8,-9.9');
  assert.equal(param(m, 'CQL_FILTER'), null); // GeoServer recusa bbox e CQL_FILTER juntos
});

test('município usa atributo quando a camada tem código do IBGE', () => {
  const mun = { ogc: { base: 'https://g/ows', camada: 'C:m', uf: { campo: 'sigla_uf' }, municipio: { campo: 'cd_mun' } } };
  assert.equal(param(urlWFS(mun, 'shp', { uf: TO, municipio: palmas }), 'CQL_FILTER'), "cd_mun='1721000'");
});

test('camada de estados traz o estado mesmo com município escolhido', () => {
  const ufs = { ogc: { base: 'https://g/ows', camada: 'C:u', sempreUF: true, uf: { campo: 'cd_uf', modo: 'codigo' } } };
  assert.equal(param(urlWFS(ufs, 'shp', { uf: TO, municipio: palmas }), 'CQL_FILTER'), "cd_uf='17'");
});

test('PRODES Cerrado: nome por extenso e sigla no mesmo campo', () => {
  const p = { ogc: { base: 'https://g/ows', camada: 'p:y', uf: { campo: 'state', modo: 'nome_ou_sigla' } } };
  const uf = { ...TO, sigla: 'GO', nome: 'Goiás' };
  assert.equal(param(urlWFS(p, 'shp', { uf }), 'CQL_FILTER'), "state IN ('GOIÁS','GO')");
});

test('camada acima do limite do servidor vira partes que cobrem tudo', () => {
  const p = { ogc: { base: 'https://g/ows', camada: 'p:y', limite: 50000, ordem: 'fid', uf: { campo: 'state' } } };
  const d = downloadsEmPartes(p, { uf: TO }, 338588);
  assert.equal(d.length, 7);
  assert.equal(param(d[6].url, 'startIndex'), '300000');
  assert.equal(param(d[6].url, 'CQL_FILTER'), "state='TO'");
  assert.equal(downloadsEmPartes(p, { uf: TO }, 50000).length, 4); // cabe em um arquivo: os quatro formatos
  assert.equal(param(urlContagem(p, { uf: TO, municipio: palmas }), 'bbox'), '-48.5,-10.5,-47.8,-9.9,EPSG:4674');
});

test('camada estadual vem inteira no próprio estado e avisa nos outros', () => {
  const c = { estado: 'TO', ogc: { base: 'https://g/ows', camada: 'n:p', municipio: { campo: 'cd_munic' }, campos: ['geometry', 'ato'] } };
  const go = { ...TO, sigla: 'GO', nome: 'Goiás' };
  assert.equal(modoRecorte(c, { uf: TO }), 'estado');
  assert.equal(modoRecorte(c, { uf: go }), 'fora');
  assert.equal(param(urlWFS(c, 'shp', { uf: go }), 'bbox'), null);
  assert.equal(param(urlWFS(c, 'shp', { uf: TO }), 'CQL_FILTER'), null);
  assert.equal(param(urlWFS(c, 'shp', { uf: TO, municipio: palmas }), 'CQL_FILTER'), "cd_munic='1721000'");
  assert.equal(param(urlWFS(c), 'propertyName'), 'geometry,ato');
});

test('camada suspensa não oferece recorte, com ou sem estado', () => {
  const c = { ...semUF, estado: 'TO', suspensa: 'fora do ar' };
  assert.equal(modoRecorte(c, null), 'suspensa');
  assert.equal(modoRecorte(c, { uf: TO, municipio: palmas }), 'suspensa');
});

test('camada por ano troca a tabela, o período e o nome', () => {
  const c = { nome: 'Focos', ogc: { base: 'b', camada: 'f_{ANO}_x', anos: { de: 1998, ate: 2025 } } };
  const hoje = new Date(2026, 11, 30);
  const velho = comAno(c, 2010, hoje);
  assert.deepEqual([velho.ogc.camada, velho.ogc.tempo, velho.nome, velho.ano], ['f_2010_x', '2010-01-01/2010-12-31', 'Focos, 2010', 2010]);
  for (const ano of [null, 1997, 2026]) assert.equal(comAno(c, ano, hoje).ogc.camada, 'f_ano_atual_x');
  assert.equal(comAno(c, null, hoje).ano, 2026);
  assert.equal(comAno(c, null, hoje).ogc.emCurso, true);
  // Virada: 2026 ainda não saiu, então o padrão é 2025, mas o ano novo pode ser escolhido.
  const janeiro = new Date(2027, 0, 1);
  for (const ano of [null, 0, 2026]) assert.equal(comAno(c, ano, janeiro).ogc.camada, 'f_2025_x');
  assert.deepEqual([comAno(c, 2027, janeiro).ogc.camada, comAno(c, 2027, janeiro).ogc.emCurso], ['f_ano_atual_x', true]);
  assert.equal(comAno(semUF, 2010), semUF);
});

test('folhas do Topodata que cobrem o recorte', () => {
  const folhas = ['00N51_', '00S51_', '01N51_', '09S48_', '09S495', '10S48_', '10S495', '11S495', '10S51_'];
  assert.deepEqual(folhasDoRecorte({ uf: TO, municipio: palmas }, folhas), ['09S48_', '09S495', '10S48_', '10S495']);
  assert.deepEqual(folhasDoRecorte({ uf: { bbox: [-50.9, 0.2, -50.1, 0.8] } }, folhas), ['01N51_']);
  assert.equal(urlFolha('10S495', 'ZN'), 'https://data.inpe.br/bdc/data/topodata/v001/10S/495/10S495ZN.tif');
  assert.equal(modoRecorte({ folhas: 'ZN' }, null), 'escolher');
  assert.equal(modoRecorte({ folhas: 'ZN' }, { uf: TO }), 'folhas');
  const incra = { ogc: { exigeUF: true, uf: { campo: 'uf_id', modo: 'codigo' } } };
  assert.equal(modoRecorte(incra, null), 'escolher');
  assert.equal(modoRecorte(incra, { uf: TO }), 'atributo');
});

test('pasta do município na FBDS', () => {
  const f = { nomes: { 1708254: 'FORTALEZA_DO_TABOCAO' }, faltam: ['4314902'] };
  assert.equal(nomePasta({ codigo: '1', nome: "Olhos-d'Água" }, f), 'OLHOS_DAGUA');
  assert.equal(nomePasta({ codigo: '2', nome: 'São Félix do Tocantins' }, f), 'SAO_FELIX_DO_TOCANTINS');
  assert.equal(nomePasta({ codigo: '1708254', nome: 'Tabocão' }, f), 'FORTALEZA_DO_TABOCAO');
  assert.equal(nomePasta({ codigo: '4314902', nome: 'Porto Alegre' }, f), null);
  assert.equal(modoRecorte({ pasta: 'APP' }, { uf: TO }), 'escolher');
  assert.equal(modoRecorte({ pasta: 'APP' }, { uf: TO, municipio: palmas }), 'pasta');
});

test('SGB: só oferece o que foi mapeado, com o nome que o órgão usa', () => {
  const c = {
    cobertura: { 1721000: ['PALMAS'], 2400208: ['AÇU', "PAU D'ARCO"] },
    ogc: { base: 'b', camada: 'x', uf: { campo: 'uf', modo: 'igual' }, municipio: { campo: 'municipio', modo: 'nome' } },
  };
  const assu = { uf: { sigla: 'RN', codigo: '24' }, municipio: { codigo: '2400208', nome: 'Assú' } };
  assert.equal(modoRecorte(c, null), 'brasil');
  assert.equal(modoRecorte(c, { uf: { ...TO, codigo: '17' }, municipio: { codigo: '1702109' } }), 'vazio');
  assert.equal(modoRecorte(c, { uf: { sigla: 'AC', codigo: '12' } }), 'vazio');
  assert.equal(modoRecorte(c, assu), 'atributo');
  assert.equal(new URL(downloads(c, assu)[0].url, 'https://a').searchParams.get('CQL_FILTER'), "uf='RN' AND municipio IN ('AÇU','PAU D''ARCO')");
  const cartas = { cartas: true, cobertura: { 1721000: '21792' } };
  assert.equal(modoRecorte(cartas, { uf: { ...TO, codigo: '17' } }), 'escolher');
  assert.equal(modoRecorte(cartas, { uf: { ...TO, codigo: '17' }, municipio: { codigo: '1721000' } }), 'carta');
  assert.equal(modoRecorte(cartas, assu), 'vazio');
  assert.equal(urlCarta(cartas, { codigo: '1721000' }), 'https://rigeo.sgb.gov.br/handle/doc/21792');
});

test('nome do arquivo diz a camada e o lugar que vem nele', () => {
  const r = { uf: TO, municipio: { ...palmas, nome: "Pau D'Arco" } };
  const c = (ogc, mais) => ({ id: 'x', ogc: { base: 'https://a/ows', camada: 'c', ...ogc }, ...mais });
  assert.equal(nomeArquivo(c(), r), 'x_pau-d-arco-to.zip');
  assert.equal(nomeArquivo(c(), { uf: TO }), 'x_to.zip');
  assert.equal(nomeArquivo(c()), 'x_brasil.zip');
  assert.equal(nomeArquivo(c({ uf: { campo: 'u' } }), r, 'csv', 1), 'x_pau-d-arco-to_parte-2.csv');
  assert.equal(nomeArquivo(c({ uf: { campo: 'u' }, sempreUF: true }), r), 'x_to.zip');
  assert.equal(nomeArquivo(c({}, { estado: 'TO' }), { uf: TO }), 'x_estado-inteiro.zip');
  assert.equal(param(urlWFS(c(), 'geojson', r), 'format_options'), 'filename:x_pau-d-arco-to.geojson');
});

test('acha o município como a pessoa digita', () => {
  const l = [['1', 'Gurupi', 'TO'], ['2', 'Araguaína', 'TO'], ['3', 'Porto', 'PI'], ['4', 'Porto Nacional', 'TO']];
  for (const t of ['Gurupi', ' gurupi ', 'Gurupi (TO)', 'gurupi - to', 'Gurupi/TO', 'Gurupi, TO']) assert.equal(acharMunicipio(l, 'TO', t)?.[0], '1', t);
  assert.equal(acharMunicipio(l, 'TO', 'araguaina')[0], '2');
  for (const t of ['Porto', 'Guru', '']) assert.equal(acharMunicipio(l, 'TO', t), null, t);
});

test('raster do GeoServer sai recortado pelo município', () => {
  const c = { estado: 'TO', wcs: { base: 'https://a/ows', camada: 'g__v' } };
  assert.equal(modoRecorte(c, { uf: TO }), 'estado');
  assert.equal(modoRecorte(c, { uf: TO, municipio: palmas }), 'retangulo');
  assert.equal(modoRecorte(c, { uf: { sigla: 'MA' } }), 'fora');
  assert.equal(new URL(urlWCS(c, { uf: TO })).searchParams.has('subset'), false);
  const [x1, y1, x2, y2] = palmas.bbox;
  const [{ rotulo, url }] = downloads(c, { uf: TO, municipio: palmas });
  assert.equal(rotulo, 'GeoTIFF');
  assert.deepEqual(new URL(url).searchParams.getAll('subset'), [`Long(${x1},${x2})`, `Lat(${y1},${y2})`]);
});

test('arquivos por UF', () => {
  assert.deepEqual(downloads(porUF).map((d) => d.url), ['https://a/BRASIL.zip']);
  assert.deepEqual(downloads(porUF, { uf: TO }).map((d) => d.url), ['https://a/TO.zip']);
  assert.equal(modoRecorte({ arquivos: [{ url: 'https://a/b.zip' }] }, { uf: TO }), 'inteiro');
});

test('referência traz autoria, título e data de acesso', () => {
  const r = referencia({ nome: 'Biomas', escala: '1:250.000', ano: 2019, pagina: 'https://p' },
    { nome: 'Instituto X', sigla: 'IX', local: 'Rio de Janeiro' }, new Date(2026, 11, 30));
  assert.equal(r, 'INSTITUTO X (IX). Biomas. Rio de Janeiro: IX, 2019. Escala 1:250.000. Formato shapefile. Disponível em: https://p. Acesso em: 30 dez. 2026.');
});

test('catálogo é consistente', () => {
  const cat = JSON.parse(readFileSync(new URL('../docs/data/catalogo.json', import.meta.url)));
  const ids = new Set(cat.camadas.map((c) => c.id));
  assert.equal(ids.size, cat.camadas.length, 'ids repetidos');
  const temas = new Set(cat.temas.map((t) => t.id));
  for (const c of cat.camadas) {
    assert.ok(temas.has(c.tema), `${c.id}: tema`);
    assert.ok(cat.fontes[c.fonte], `${c.id}: fonte`);
    assert.match(c.pagina, /^https?:/, `${c.id}: página`);
    assert.ok(['poligono', 'linha', 'ponto', 'imagem'].includes(c.geometria), `${c.id}: geometria`);
    assert.ok(c.ogc || c.arquivos?.length || c.portal || c.folhas || c.pasta || c.cartas || c.wcs, `${c.id}: sem download`);
    for (const { url } of c.arquivos ?? []) {
      assert.ok(/^https?:/.test(url) || existsSync(new URL(`../docs/${url}`, import.meta.url)), `${c.id}: ${url} não existe`);
    }
  }
  for (const k of cat.kits) for (const id of k.camadas) assert.ok(ids.has(id), `kit ${k.id}: ${id}`);
});

test('a página aponta para a versão atual dos arquivos', async () => {
  const { execFileSync } = await import('node:child_process');
  const raiz = new URL('..', import.meta.url).pathname;
  const v = execFileSync('python3', ['-c', 'import versao; print(versao.versao())'], { cwd: `${raiz}scripts`, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } }).toString().trim();
  const usadas = readFileSync(`${raiz}docs/index.html`, 'utf8').match(/\?v=\w+/g);
  assert.deepEqual(usadas, Array(3).fill(`?v=${v}`), 'rode python3 scripts/versao.py');
});

test('o ícone de ajuda aponta para um PDF que existe', () => {
  const pagina = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
  const arquivo = pagina.match(/id="ajuda" href="([^"?]+)/)[1];
  assert.equal(readFileSync(new URL(`../docs/${arquivo}`, import.meta.url)).subarray(0, 5).toString(), '%PDF-');
});
