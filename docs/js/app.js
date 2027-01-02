import { acharMunicipio, buscar, comAno, downloads, downloadsEmPartes, filtroCQL, folhasDoRecorte, modoRecorte, nomePasta, normalizar, referencia, urlCarta, urlContagem, urlFolha } from './nucleo.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...filhos) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...filhos.filter((f) => f != null));
  return n;
};
const ler = (arq) => fetch(`data/${arq}.json${new URL(import.meta.url).search}`).then((r) => {
  if (!r.ok) throw new Error(`${arq}: ${r.status}`);
  return r.json();
});

let cat, terr, status, grades, sgb, mapa, contorno;
const porId = new Map(); // camadas já com o ano escolhido
const imagens = new Map(); // id da camada -> { overlay, pedido, situacao }
const estado = { texto: '', ativa: null, marcadas: new Set(), uf: null, municipio: null, naoAchado: '', ano: null, padrao: true, abertos: new Set() };
const recorte = () => (estado.uf ? { uf: estado.uf, municipio: estado.municipio } : null);
const nomeRecorte = () => (estado.municipio ? `${estado.municipio.nome} (${estado.uf.sigla})` : estado.uf?.nome ?? 'Brasil inteiro');

/* ---------- lista ---------- */

function simbolo({ geometria, cor }) {
  const forma = {
    poligono: `<path d="M3 6 11 2l15 3-2 11-13 2z" fill="${cor}55" stroke="${cor}" stroke-width="2" stroke-linejoin="round"/>`,
    linha: `<path d="M2 15c6 0 6-9 12-9s6 7 14 2" fill="none" stroke="${cor}" stroke-width="2.5" stroke-linecap="round"/>`,
    ponto: `<g fill="${cor}"><circle cx="8" cy="7" r="3"/><circle cx="20" cy="6" r="3"/><circle cx="14" cy="15" r="3"/></g>`,
    imagem: `<g fill="${cor}"><path d="M4 2h22v16H4z" opacity=".3"/><path d="M4 2h7v5H4zM18 2h8v5h-8zM11 7h7v6h-7zM4 13h7v5H4zM18 13h8v5h-8z"/></g>`,
  }[geometria];
  const s = el('span');
  s.innerHTML = `<svg class="simbolo" viewBox="0 0 30 20" aria-hidden="true">${forma}</svg>`;
  return s.firstChild;
}

function desenharLista() {
  const achadas = buscar(cat.camadas, { texto: estado.texto }, cat.fontes);
  $('contagem').textContent = achadas.length
    ? `${achadas.length} ${achadas.length === 1 ? 'camada' : 'camadas'}${estado.texto ? ` para “${estado.texto}”` : ''}`
    : `Nenhuma camada para “${estado.texto}”. Tente um termo mais geral, como “solo” ou “água”.`;
  $('lista').replaceChildren(...cat.temas.flatMap((t) => {
    const itens = achadas.filter((c) => c.tema === t.id);
    if (!itens.length) return [];
    const titulo = el('summary', {}, el('h2', { textContent: t.nome }), el('span', { className: 'conta' }));
    // Durante a busca, tudo o que foi achado fica à mostra; depois volta como a pessoa deixou.
    const tema = el('details', { className: 'tema', open: !!estado.texto || estado.abertos.has(t.id) }, titulo, el('ul', {}, ...itens.map(itemLista)));
    // No fim da lista, para não precisar voltar ao título. A vista vai para ele, que é onde a pessoa estava.
    const recolher = botao('Recolher', () => {
      tema.open = false;
      if (!estado.texto) estado.abertos.delete(t.id);
      titulo.focus({ preventScroll: true });
      titulo.scrollIntoView({ block: 'nearest' });
    });
    recolher.className = 'recolher';
    recolher.setAttribute('aria-label', `Recolher ${t.nome}`);
    tema.append(recolher);
    titulo.addEventListener('click', () => { if (!estado.texto) estado.abertos[tema.open ? 'delete' : 'add'](t.id); });
    return tema;
  }));
}

function itemLista(c) {
  const caixa = el('input', { type: 'checkbox', checked: estado.marcadas.has(c.id) });
  caixa.setAttribute('aria-label', `Marcar ${c.nome}`);
  caixa.addEventListener('change', () => {
    // Marcar também abre a camada, para o botão de baixar ser sempre o da última escolhida.
    if (caixa.checked) { estado.ativa = c.id; estado.padrao = false; estado.abertos.add(c.tema); }
    marcar([c.id], caixa.checked);
    if (caixa.checked) li.scrollIntoView({ block: 'nearest' });
  });
  const abrir = el('button', { type: 'button', className: 'abrir' },
    simbolo(c), el('span', {}, c.nome, el('small', { textContent: cat.fontes[c.fonte].sigla })));
  abrir.addEventListener('click', () => ativar(c.id, true));
  // Só aparece no celular, na camada escolhida: lá o mapa e os downloads ficam em outra tela.
  const ver = botao('Ver mapa e baixar', () => ativar(c.id, true));
  ver.className = 'primario ver';
  const li = el('li', { className: 'camada' }, el('label', { className: 'marcar' }, caixa), abrir, ver);
  li.dataset.id = c.id;
  return li;
}

function sincronizarLista() {
  for (const li of document.querySelectorAll('.camada')) {
    const ativa = li.dataset.id === estado.ativa;
    li.classList.toggle('ativa', ativa);
    li.querySelector('.abrir').setAttribute('aria-current', ativa);
    li.querySelector('input').checked = estado.marcadas.has(li.dataset.id);
  }
  for (const conta of document.querySelectorAll('.conta')) {
    const caixas = [...conta.closest('.tema').querySelectorAll('input')];
    const n = caixas.filter((x) => x.checked).length;
    conta.textContent = n ? `${n} de ${caixas.length}` : caixas.length;
    conta.title = n ? `${n} de ${caixas.length} marcadas` : `${caixas.length} camadas`;
    conta.classList.toggle('tem', n > 0);
  }
  for (const b of $('kits').children) {
    b.setAttribute('aria-pressed', cat.kits[b.dataset.i].camadas.every((id) => estado.marcadas.has(id)));
  }
}

/* ---------- detalhe ---------- */

const nomeUF = (sigla) => terr.ufs.find((u) => u.sigla === sigla).nome;

const EXPLICA = {
  brasil: (c) => (c.pesado ? 'Esta camada é pesada para o Brasil inteiro e o servidor pode recusar. Escolha um estado ou município.' : ''),
  atributo: (c) => `O arquivo virá só com ${c.ogc.sempreUF ? estado.uf.nome : nomeRecorte()}.`,
  arquivo: () => `Há um arquivo próprio para ${estado.uf.nome}.${estado.municipio ? ' O órgão não separa por município.' : ''}`,
  retangulo: () => `O arquivo virá com tudo o que toca o retângulo tracejado em volta de ${nomeRecorte()}. Para o limite exato, recorte no QGIS com a camada de municípios.`,
  inteiro: () => 'O órgão só publica o arquivo completo. Recorte no QGIS depois de baixar.',
  portal: (c) => (c.geometria === 'imagem'
    ? `É uma imagem (GeoTIFF), que o QGIS abre como camada raster. Na plataforma, escolha ${estado.uf ? nomeRecorte() : 'o estado ou município'} e o ano e clique em Download.`
    : 'O download é feito no site do órgão.'),
  suspensa: (c) => c.suspensa,
  carta: () => 'Na página da carta, baixe o .zip dos dados vetoriais, que em geral começa com “sig”. Ele traz os shapefiles e pode passar de 1 GB. O PDF é o mapa pronto.',
  vazio: (c) => `O ${cat.fontes[c.fonte].sigla} não tem nada mapeado em ${nomeRecorte()} nesta camada. Isso não quer dizer que não haja risco no lugar.`,
  escolher: (c) => (c.cartas ? 'Há uma carta por município. Escolha o estado e o município.' : c.pasta ? 'Os arquivos são separados por município. Escolha o estado e o município.' : c.folhas ? 'Escolha um estado ou município para ver quais folhas baixar.' : 'O arquivo do Brasil inteiro passa do limite do servidor. Escolha um estado ou município.'),
  folhas: () => 'Cada folha é uma imagem (GeoTIFF). Se houver mais de uma, junte no QGIS em Raster > Miscelânea > Mosaico (ou Mesclar, conforme a versão). Depois recorte em Raster > Extrair > Recortar raster pela camada de máscara.',
  pasta: (c) => (nomePasta(estado.municipio, grades.fbds)
    ? 'O pacote .tar abre no Windows 11 com dois cliques e no Windows 10 com o 7-Zip. O servidor da FBDS às vezes recusa o pedido: se der erro, espere um pouco e tente de novo.'
    : `A ${cat.fontes[c.fonte].sigla} não mapeou ${nomeRecorte()}.`),
  estado: () => `Esta camada só cobre um estado (${estado.uf.nome}) e virá inteira.`,
  fora: (c) => `Esta camada só existe para ${nomeUF(c.estado)}. Não há dados dela em ${estado.uf.nome}.`,
};

// Versão curta, para a lista de downloads
const RESUMO = {
  atributo: (c) => (c.ogc.sempreUF ? estado.uf.nome : nomeRecorte()),
  retangulo: () => `Retângulo em volta de ${nomeRecorte()}`,
  arquivo: () => estado.uf.nome,
  inteiro: () => 'Arquivo completo, sem recorte',
  portal: () => 'Download no site do órgão',
  suspensa: () => 'Fora do ar no site do órgão',
  carta: () => nomeRecorte(),
  vazio: (c) => `O ${cat.fontes[c.fonte].sigla} não tem nada mapeado em ${nomeRecorte()}`,
  escolher: (c) => (c.pasta || c.cartas ? 'Escolha um município para baixar' : 'Escolha um estado ou município para baixar'),
  folhas: () => `Folhas que cobrem ${nomeRecorte()}`,
  pasta: (c) => (nomePasta(estado.municipio, grades.fbds) ? nomeRecorte() : `A ${cat.fontes[c.fonte].sigla} não mapeou ${nomeRecorte()}`),
  estado: () => estado.uf.nome,
  fora: (c) => `Só existe para ${nomeUF(c.estado)}`,
  brasil: (c) => (c.estado ? nomeUF(c.estado) : c.pesado ? 'Brasil inteiro (pesada, prefira escolher um estado)' : 'Brasil inteiro'),
};

const dataBR = (iso) => iso.split('-').reverse().join('/');
function situacao(c) {
  if (c.suspensa) return el('span', { className: 'situacao-falha', textContent: 'Fora do ar' });
  const s = status[c.id];
  if (!s) return null;
  const texto = {
    ok: `Download testado em ${dataBR(s.data)}`,
    nao_testado: 'Endereço tirado da página do órgão, ainda sem teste automático',
    falha: `Falhou no teste de ${dataBR(s.data)}. Se não baixar, use a página da fonte.`,
  }[s.situacao];
  return el('span', { className: `situacao-${s.situacao}`, textContent: texto });
}

const link = (href, textContent, className = '') => el('a', { href, textContent, className, target: '_blank', rel: 'noopener' });
const botao = (textContent, aoClicar) => {
  const b = el('button', { type: 'button', textContent });
  b.addEventListener('click', aoClicar);
  return b;
};

// O site da FBDS só entrega a pasta inteira por formulário. Ele chama o pacote de .zip, mas o conteúdo é .tar.
function baixarPasta(url, arquivo, className) {
  const campos = { action: 'download', as: arquivo, type: 'php-tar', baseHref: new URL(url).pathname, hrefs: '' };
  return el('form', { method: 'post', action: url, target: '_blank' },
    ...Object.entries(campos).map(([name, value]) => el('input', { type: 'hidden', name, value })),
    el('button', { className, textContent: 'Baixar pacote (.tar)' }));
}

const contagens = new Map(); // endereço da contagem -> promessa com o total de feições
function contar(c) {
  const url = urlContagem(c, recorte());
  if (!contagens.has(url)) {
    contagens.set(url, fetch(url).then((r) => r.text()).then((t) => {
      const m = t.match(/numberOfFeatures="(\d+)"/);
      if (!m) throw new Error('contagem sem resposta');
      return Number(m[1]);
    }).catch((e) => { contagens.delete(url); throw e; }));
  }
  return contagens.get(url);
}

const MAX_PARTES = 20;
const num = (n) => n.toLocaleString('pt-BR');

// Preenche os links de uma camada. O INPE corta o arquivo em 50 mil polígonos sem avisar,
// por isso essas camadas são contadas antes e divididas em partes.
async function preencherLinks(c, caixa, nota, resumido) {
  const mostrar = (lista) => caixa.replaceChildren(...lista.map((d, i) =>
    link(d.url, i || d.rotulo.startsWith('Parte') ? d.rotulo : `Baixar ${d.rotulo}`, !i && (c.ogc || c.wcs) && !resumido ? 'primario' : '')));
  if (c.suspensa) return caixa.replaceChildren();
  if (estado.naoAchado) {
    nota.textContent = `Não há município “${estado.naoAchado}” em ${estado.uf.nome}. Corrija o nome ou apague o campo para baixar o estado.`;
    return caixa.replaceChildren();
  }
  const modo = modoRecorte(c, recorte());
  if (modo === 'escolher' || modo === 'vazio') return caixa.replaceChildren();
  if (modo === 'carta') return caixa.replaceChildren(link(urlCarta(c, estado.municipio), `Abrir a carta de ${estado.municipio.nome}`, resumido ? '' : 'primario'));
  if (modo === 'folhas') {
    const folhas = folhasDoRecorte(recorte(), grades.topodata);
    if (folhas.length > MAX_PARTES) {
      nota.textContent = `São ${folhas.length} folhas para ${nomeRecorte()}. Escolha um município ou baixe pelo site do INPE.`;
      return caixa.replaceChildren(link(c.pagina, 'Abrir o site do INPE'));
    }
    return caixa.replaceChildren(...folhas.map((id, i) =>
      link(urlFolha(id, c.folhas), i ? id : `Baixar ${id}`, i || resumido ? '' : 'primario')));
  }
  if (modo === 'pasta') {
    const pasta = nomePasta(estado.municipio, grades.fbds);
    if (!pasta) return caixa.replaceChildren();
    const url = `${c.pagina}${estado.uf.sigla}/${pasta}/${c.pasta}/`;
    return caixa.replaceChildren(baixarPasta(url, `${pasta}_${c.pasta}.tar`, resumido ? '' : 'primario'), link(url, 'Abrir a pasta'));
  }
  if (c.portal) {
    const acessos = c.acessos ?? [{ rotulo: 'Abrir o site do órgão', url: c.pagina }];
    return caixa.replaceChildren(...acessos.map((a, i) => link(a.url, a.rotulo, i || resumido ? '' : 'primario')));
  }
  const enxugar = (lista) => (resumido && c.ogc && !lista[0].rotulo.startsWith('Parte') ? lista.slice(0, 1) : lista);
  if (c.ogc?.emCurso) return preencherAnoEmCurso(c, caixa, nota, () => mostrar(enxugar(downloads(c, recorte()))));
  if (!c.ogc?.limite) return mostrar(enxugar(downloads(c, recorte())));

  const pedido = urlContagem(c, recorte());
  caixa.dataset.pedido = pedido;
  nota.textContent = 'Contando os polígonos do recorte…';
  const sigla = cat.fontes[c.fonte].sigla;
  try {
    const total = await contar(c);
    if (caixa.dataset.pedido !== pedido) return;
    const partes = Math.ceil(total / c.ogc.limite);
    if (!total) {
      nota.textContent = `Não há polígonos desta camada em ${nomeRecorte()}.`;
    } else if (partes > MAX_PARTES) {
      nota.textContent = `São ${num(total)} polígonos, e o ${sigla} entrega no máximo ${num(c.ogc.limite)} por arquivo. Escolha um estado ou baixe a base completa no site do ${sigla}.`;
      caixa.replaceChildren(link(c.pagina, `Abrir o site do ${sigla}`));
    } else {
      mostrar(enxugar(downloadsEmPartes(c, recorte(), total)));
      nota.textContent = partes > 1
        ? `São ${num(total)} polígonos, e o ${sigla} entrega no máximo ${num(c.ogc.limite)} por arquivo. Baixe todas as partes e junte no QGIS com “Mesclar camadas vetoriais”.`
        : `${num(total)} ${total === 1 ? 'polígono' : 'polígonos'} no recorte.`;
    }
  } catch {
    if (caixa.dataset.pedido !== pedido) return;
    mostrar(enxugar(downloads(c, recorte())));
    nota.textContent = `Não foi possível contar os polígonos. O ${sigla} entrega no máximo ${num(c.ogc.limite)} por arquivo: se o seu vier com esse número exato, está incompleto.`;
  }
}

// A tabela do ano em curso pode estar vazia, e o servidor entregaria um arquivo sem nada.
async function preencherAnoEmCurso(c, caixa, nota, mostrar) {
  const pedido = urlContagem(c, recorte());
  caixa.dataset.pedido = pedido;
  nota.textContent = 'Conferindo se já há dados…';
  const total = await contar(c).catch(() => null);
  if (caixa.dataset.pedido !== pedido) return;
  nota.textContent = total === 0 ? `O ${cat.fontes[c.fonte].sigla} ainda não tem dados de ${c.ano} em ${nomeRecorte()}. Escolha outro ano.` : '';
  if (total !== 0) mostrar();
}

function escolherAno(ano) {
  estado.ano = ano || null;
  for (const c of cat.camadas) porId.set(c.id, comAno(c, estado.ano));
}

function seletorAno({ ano, ogc: { anos } }) {
  const atual = new Date().getFullYear();
  const s = el('select', { id: 'ano' }, el('option', { value: atual, textContent: `${atual} (até agora)` }));
  for (let a = atual - 1; a >= anos.de; a--) {
    const falta = a > anos.ate;
    s.append(el('option', { value: a, disabled: falta, textContent: falta ? `${a} (ainda não publicado)` : a }));
  }
  s.value = ano;
  s.addEventListener('change', () => { escolherAno(s.value); atualizar(); $('ano').focus(); });
  return el('p', { className: 'campo ano' }, el('label', { htmlFor: 'ano', textContent: 'Ano' }), s);
}

function desenharDetalhe() {
  const c = porId.get(estado.ativa);
  if (!c) return;
  const f = cat.fontes[c.fonte];
  const linhas = [
    ['Fonte', link(c.pagina, f.nome)], ['Escala', c.escala], ['Resolução', c.resolucao], ['Versão', c.ano],
    ['Formato', c.ogc ? 'Shapefile, GeoJSON, KML ou CSV' : c.formato ?? (c.portal ? null : 'Shapefile')], ['Licença', c.licenca], ['Situação', situacao(c)],
  ].filter(([, v]) => v);
  const modo = modoRecorte(c, recorte());
  const contado = c.ogc?.limite && !estado.uf;
  const caixa = el('div', { className: 'baixar' });
  const nota = el('p', { className: 'nota' });
  nota.setAttribute('role', 'status');
  preencherLinks(c, caixa, nota);
  // Sob o mapa fica só o necessário para baixar; o resto abre na janela "Sobre a camada".
  $('detalhe').replaceChildren(
    el('div', { className: 'texto' },
      el('h2', { textContent: c.nome }),
      estado.naoAchado ? null : el('p', { className: 'resumo', textContent: RESUMO[modo](c) }), nota),
    ...(c.ogc?.anos ? [seletorAno(c)] : []), caixa,
    botao('Sobre a camada', () => $('sobre').showModal()));
  $('sobre-titulo').textContent = c.nome;
  const explica = estado.naoAchado || contado ? '' : EXPLICA[modo](c);
  $('sobre-corpo').replaceChildren(
    c.aviso ? el('p', { className: 'aviso', textContent: c.aviso }) : '',
    ...[c.descricao, explica, c.observacao].filter(Boolean).map((textContent) => el('p', { textContent })),
    el('dl', { className: 'ficha' }, ...linhas.flatMap(([t, v]) => [el('dt', { textContent: t }), el('dd', {}, v instanceof Node ? v : String(v))])),
    el('div', { className: 'acoes' },
      botao('Copiar referência ABNT', () => copiar(referencia(c, f), 'Referência copiada')),
      c.ogc && !c.suspensa ? botao('Copiar endereço WFS para o QGIS', () => copiar(`${c.ogc.base}?service=WFS&request=GetCapabilities`, `Endereço copiado. No QGIS, procure a camada ${c.ogc.camada}`)) : null));
}

/* ---------- mapa ---------- */

const BRASIL = [[-33.8, -74], [5.3, -34.7]];

// Estilo com a mesma cor do símbolo da lista: o mapa fica legível sem legenda à parte.
function sld(c) {
  const css = (tipo, o) => Object.entries(o).map(([k, v]) => `<CssParameter name="${tipo}${k}">${v}</CssParameter>`).join('');
  const linha = (w) => `<Stroke>${css('stroke', { '': c.cor, '-width': w })}</Stroke>`;
  // Em milhares de polígonos pequenos, o contorno faria o desmatamento parecer maior do que é.
  const semContorno = c.tema === 'desmatamento';
  const regra = {
    poligono: `<PolygonSymbolizer><Fill>${css('fill', { '': c.cor, '-opacity': semContorno ? 0.85 : 0.3 })}</Fill>${semContorno ? '' : linha(c.pesado ? 0.3 : 0.8)}</PolygonSymbolizer>`,
    linha: `<LineSymbolizer>${linha(c.pesado ? 0.7 : 1.3)}</LineSymbolizer>`,
    ponto: `<PointSymbolizer><Graphic><Mark><WellKnownName>circle</WellKnownName><Fill>${css('fill', { '': c.cor })}</Fill></Mark><Size>${c.pesado ? 3 : 5}</Size></Graphic></PointSymbolizer>`,
  }[c.geometria];
  return `<StyledLayerDescriptor version="1.0.0" xmlns="http://www.opengis.net/sld"><NamedLayer><Name>${c.ogc.camada}</Name><UserStyle><FeatureTypeStyle><Rule>${regra}</Rule></FeatureTypeStyle></UserStyle></NamedLayer></StyledLayerDescriptor>`;
}

// Camadas sem WFS podem ter só a prévia (`wms`), nas cores do órgão.
const servico = (c) => c?.ogc ?? c?.wms;

function urlMapa(c, limites, tam) {
  const a = L.CRS.EPSG3857.project(limites.getSouthWest());
  const b = L.CRS.EPSG3857.project(limites.getNorthEast());
  const p = new URLSearchParams({
    service: 'WMS', version: '1.1.1', request: 'GetMap', srs: 'EPSG:3857', format: 'image/png', transparent: 'true',
    layers: servico(c).camada, bbox: [a.x, a.y, b.x, b.y].join(','), width: tam.x, height: tam.y,
  });
  if (!c.ogc) {
    p.set('styles', '');
    return `${c.wms.base}?${p}`;
  }
  if (c.ogc.coresOficiais) p.set('styles', '');
  else p.set('SLD_BODY', sld(c));
  if (modoRecorte(c, recorte()) === 'atributo') p.set('CQL_FILTER', filtroCQL(c.ogc, recorte(), c.cobertura));
  if (c.ogc.tempo) p.set('time', c.ogc.tempo);
  return `${c.ogc.base}?${p}`;
}

const ZOOM_PESADO = 5.5; // abaixo disso, camadas com milhões de feições sobrecarregam o servidor
const longe = (c) => c.pesado && mapa.getZoom() < ZOOM_PESADO;

function avisoMapa() {
  const c = porId.get(estado.ativa);
  const regs = [...imagens.values()];
  let t = '';
  if (c?.suspensa) t = 'O serviço desta camada está fora do ar';
  else if (c && !servico(c)) t = 'Esta camada não tem prévia no mapa';
  else if (c && longe(c)) t = 'Escolha um estado ou aproxime o mapa para ver esta camada';
  else if (regs.some((r) => r.situacao === 'carregando')) t = 'Carregando o mapa…';
  else if (imagens.get(c?.id)?.situacao === 'falha') t = 'O servidor não respondeu à prévia. O download pode funcionar mesmo assim.';
  $('aviso-mapa').hidden = !t;
  $('aviso-mapa').textContent = t;
}

// Troca a imagem da camada quando a nova chega. O IBGE recusa pedidos em rajada, por isso a segunda tentativa.
function pedirImagem(reg, c, url, limites, tentativa = 1) {
  reg.pedido = url;
  reg.situacao = 'carregando';
  const atual = () => reg.pedido === url && imagens.get(c.id) === reg;
  const nova = L.imageOverlay(url, limites, { zIndex: { poligono: 200, linha: 300, ponto: 400 }[c.geometria] });
  nova.once('load', () => {
    if (!atual()) return nova.remove();
    reg.overlay?.remove();
    reg.overlay = nova;
    reg.situacao = 'pronta';
    avisoMapa();
  }).once('error', () => {
    nova.remove();
    if (!atual()) return;
    if (tentativa < 3) return setTimeout(() => atual() && pedirImagem(reg, c, url, limites, tentativa + 1), 1500 * tentativa);
    reg.overlay?.remove();
    reg.overlay = null;
    reg.situacao = 'falha';
    avisoMapa();
  }).addTo(mapa);
}

// Uma imagem por camada a cada movimento, em vez de dezenas de quadros: poupa os servidores públicos.
function desenharMapa() {
  const limites = mapa.getBounds();
  const tam = mapa.getSize();
  const visiveis = new Set([...estado.marcadas, estado.ativa].filter((id) => servico(porId.get(id)) && !porId.get(id).suspensa && !longe(porId.get(id))));
  for (const [id, reg] of imagens) if (!visiveis.has(id)) { reg.overlay?.remove(); imagens.delete(id); }
  if (tam.x && tam.y) {
    for (const id of visiveis) {
      const url = urlMapa(porId.get(id), limites, tam);
      if (!imagens.has(id)) imagens.set(id, {});
      if (imagens.get(id).pedido !== url) pedirImagem(imagens.get(id), porId.get(id), url, limites);
    }
  }
  avisoMapa();
}

let esperaMapa;
function agendarMapa() {
  clearTimeout(esperaMapa);
  esperaMapa = setTimeout(desenharMapa, 200);
}

function enquadrar() {
  contorno?.remove();
  contorno = null;
  const t = estado.municipio ?? estado.uf;
  let limites = BRASIL;
  if (t) {
    const [x1, y1, x2, y2] = t.bbox;
    limites = [[y1, x1], [y2, x2]];
    contorno = L.rectangle(limites, { color: '#17262b', weight: 1.5, dashArray: '6 5', fill: false, interactive: false, pane: 'contorno' }).addTo(mapa);
  }
  mapa.fitBounds(limites, { animate: false });
  estado.enquadrado = true;
}

/* ---------- ações ---------- */

function atualizar() {
  sincronizarLimpar();
  sincronizarLista();
  desenharDetalhe();
  agendarMapa();
  const n = estado.marcadas.size;
  $('selecao').hidden = !n;
  $('selecao-texto').textContent = `${n} ${n === 1 ? 'camada marcada' : 'camadas marcadas'}, ${nomeRecorte()}`;
  const p = new URLSearchParams();
  if (estado.ativa && !estado.padrao) p.set('camada', estado.ativa);
  if (estado.uf) p.set('uf', estado.uf.sigla);
  if (estado.municipio) p.set('mun', estado.municipio.codigo);
  if (estado.ano) p.set('ano', estado.ano);
  if (n) p.set('marcadas', [...estado.marcadas].join('.'));
  history.replaceState(null, '', `#${p}`);
}

function ativar(id, abrirPainel) {
  estado.ativa = id;
  estado.padrao = false;
  estado.abertos.add(porId.get(id).tema);
  if (abrirPainel && matchMedia('(max-width:820px)').matches) {
    document.body.classList.add('ver-painel');
    scrollTo(0, 0);
    mapa.invalidateSize();
    enquadrar();
  }
  atualizar();
}

function marcar(ids, sim) {
  for (const id of ids) estado.marcadas[sim ? 'add' : 'delete'](id);
  atualizar();
}

function sincronizarLimpar() {
  $('limpar-filtros').disabled = !$('busca').value && !estado.uf;
}

// Só a busca, o estado e o município: as camadas marcadas têm o próprio botão.
function limparFiltros() {
  $('busca').value = '';
  estado.texto = '';
  escolherUF('');
  desenharLista();
  enquadrar();
  atualizar();
  avisar('Filtros limpos');
  // No celular, pôr o foco na busca abriria o teclado.
  if (matchMedia('(pointer:fine)').matches) $('busca').focus();
}

function escolherUF(sigla) {
  estado.uf = terr.ufs.find((u) => u.sigla === sigla) ?? null;
  estado.municipio = null;
  estado.naoAchado = '';
  const campo = $('municipio');
  campo.value = '';
  campo.disabled = !estado.uf;
  campo.placeholder = estado.uf ? 'Todos' : 'Escolha o estado';
  $('uf').value = estado.uf?.sigla ?? '';
  $('lista-municipios').replaceChildren(...terr.municipios.filter((m) => m[2] === sigla).map((m) => el('option', { value: m[1] })));
}

function escolherMunicipio(m) {
  estado.municipio = m ? { codigo: m[0], nome: m[1], bbox: m[3] } : null;
}

function abrirPacote() {
  const camadas = cat.camadas.filter((c) => estado.marcadas.has(c.id)).map((c) => porId.get(c.id));
  const retangulo = camadas.some((c) => modoRecorte(c, recorte()) === 'retangulo');
  $('pacote-recorte').textContent = `Recorte: ${nomeRecorte()}.${retangulo ? ' Onde diz “retângulo”, o arquivo traz também o que está em volta. Recorte no QGIS com a camada de municípios.' : ''}`;
  $('pacote-lista').replaceChildren(...camadas.map((c) => {
    const caixa = el('div', { className: 'links' });
    const nota = el('small');
    preencherLinks(c, caixa, nota, true);
    return el('li', {}, el('div', {}, c.nome, el('small', { textContent: RESUMO[modoRecorte(c, recorte())](c) }), nota), caixa);
  }));
  $('pacote-refs').value = camadas.map((c) => referencia(c, cat.fontes[c.fonte])).sort((a, b) => a.localeCompare(b, 'pt')).join('\n\n');
  $('pacote').showModal();
}

// O link "mailto:" não faz nada em computador sem programa de e-mail. Por isso a janela oferece também o Gmail e a cópia.
const email = {};
function abrirEmail(e, titulo, assunto, texto) {
  e.preventDefault();
  email.para = e.currentTarget.href.match(/^mailto:([^?]+)/)[1];
  email.assunto = assunto;
  $('email-titulo').textContent = titulo;
  $('email-para').textContent = email.para;
  $('email-texto').value = texto;
  atualizarEmail();
  $('email').showModal();
  const campo = $('email-texto');
  campo.focus();
  const inicio = texto ? texto.indexOf('\n') + 1 : 0;
  campo.setSelectionRange(inicio, inicio);
}

function atualizarEmail() {
  const q = (s) => encodeURIComponent(s.replace(/\n/g, '\r\n'));
  const assunto = q(email.assunto), corpo = q($('email-texto').value);
  $('email-gmail').href = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email.para)}&su=${assunto}&body=${corpo}`;
  $('email-programa').href = `mailto:${email.para}?subject=${assunto}&body=${corpo}`;
}

let relogio;
async function copiar(texto, recado) {
  try { await navigator.clipboard.writeText(texto); } catch { recado = 'O navegador bloqueou a cópia. Selecione o texto e copie manualmente.'; }
  avisar(recado);
}

function avisar(texto) {
  const r = $('recado');
  (document.querySelector('dialog[open]') ?? document.body).append(r);
  r.textContent = texto;
  r.hidden = false;
  clearTimeout(relogio);
  relogio = setTimeout(() => { r.hidden = true; }, 4500);
}

/* ---------- início ---------- */

function ligarEventos() {
  $('filtros').addEventListener('submit', (e) => e.preventDefault());
  $('busca').addEventListener('input', (e) => {
    estado.texto = e.target.value.trim();
    document.body.classList.remove('ver-painel');
    desenharLista();
    sincronizarLista();
    sincronizarLimpar();
  });
  $('limpar-filtros').addEventListener('click', limparFiltros);
  $('uf').addEventListener('change', (e) => { escolherUF(e.target.value); enquadrar(); atualizar(); });
  // Vale já na digitação: se só valesse ao sair do campo, o painel seria refeito no meio do clique em "Baixar", e o clique se perderia.
  const lerMunicipio = (texto) => {
    const m = acharMunicipio(terr.municipios, estado.uf.sigla, texto);
    const naoAchado = m ? '' : texto;
    if ((m?.[0] ?? '') === (estado.municipio?.codigo ?? '') && naoAchado === estado.naoAchado) return;
    escolherMunicipio(m);
    estado.naoAchado = naoAchado;
    enquadrar();
    atualizar();
  };
  $('municipio').addEventListener('input', (e) => {
    const texto = e.target.value.trim();
    if (!texto || acharMunicipio(terr.municipios, estado.uf.sigla, texto)) lerMunicipio(texto);
  });
  $('municipio').addEventListener('change', (e) => {
    lerMunicipio(e.target.value.trim());
    if (estado.municipio) e.target.value = estado.municipio.nome;
    if (estado.naoAchado) avisar(`Não há município “${estado.naoAchado}” em ${estado.uf.nome}`);
  });
  $('voltar').addEventListener('click', () => document.body.classList.remove('ver-painel'));
  $('limpar').addEventListener('click', () => marcar([...estado.marcadas], false));
  $('abrir-pacote').addEventListener('click', abrirPacote);
  $('fechar-pacote').addEventListener('click', () => $('pacote').close());
  $('fechar-sobre').addEventListener('click', () => $('sobre').close());
  for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  $('reportar').addEventListener('click', (e) => abrirEmail(e, 'Reportar erro', 'Erro no Bóta o Shape', `O que aconteceu:\n\n\nTela: ${location.href}`));
  $('contato').addEventListener('click', (e) => abrirEmail(e, 'Enviar mensagem', 'Contato pelo Bóta o Shape', ''));
  $('email-texto').addEventListener('input', atualizarEmail);
  $('fechar-email').addEventListener('click', () => $('email').close());
  $('email-copiar').addEventListener('click', () => copiar(`Para: ${email.para}\nAssunto: ${email.assunto}\n\n${$('email-texto').value}`, 'Mensagem copiada'));
  // O balão acompanha o mouse, à esquerda do cursor e sem cobrir o ícone. Pelo teclado, fica ao lado dele. Toque não mostra balão.
  const balao = (x, y) => {
    $('balao').hidden = false;
    $('balao').style.left = `${Math.min(x - 12, $('ajuda').getBoundingClientRect().left - 5)}px`;
    $('balao').style.top = `${y}px`;
  };
  const semBalao = () => { $('balao').hidden = true; };
  for (const tipo of ['pointerenter', 'pointermove']) $('ajuda').addEventListener(tipo, (e) => { if (e.pointerType === 'mouse') balao(e.clientX, e.clientY); });
  $('ajuda').addEventListener('focus', () => {
    const r = $('ajuda').getBoundingClientRect();
    if ($('ajuda').matches(':focus-visible')) balao(r.left, r.top + r.height / 2);
  });
  for (const tipo of ['pointerleave', 'blur', 'click']) $('ajuda').addEventListener(tipo, semBalao);
  $('copiar-refs').addEventListener('click', () => copiar($('pacote-refs').value, 'Referências copiadas'));
  mapa.on('moveend', agendarMapa);
  // A barra de seleção e a tela do celular mudam o tamanho do mapa sem redimensionar a janela.
  // Se a pessoa ainda não mexeu no mapa, ele se ajusta de novo para o recorte caber inteiro.
  for (const ev of ['pointerdown', 'wheel', 'keydown']) $('mapa').addEventListener(ev, () => { estado.enquadrado = false; }, { capture: true, passive: true });
  new ResizeObserver(() => {
    mapa.invalidateSize({ animate: false });
    if (estado.enquadrado) enquadrar();
  }).observe($('mapa'));
}

async function iniciar() {
  [cat, terr, grades, sgb, status] = await Promise.all([ler('catalogo'), ler('territorios'), ler('grades'), ler('sgb'), ler('status').catch(() => ({}))]);
  for (const c of cat.camadas) if (sgb[c.id]) c.cobertura = sgb[c.id];
  const p = new URLSearchParams(location.hash.slice(1));
  escolherAno(Number(p.get('ano')));
  $('ano-site').textContent = new Date().getFullYear();
  $('uf').append(...terr.ufs.map((u) => el('option', { value: u.sigla, textContent: u.nome })));
  $('kits').append(...cat.kits.map((k, i) => {
    const b = botao(k.nome, () => marcar(k.camadas, b.getAttribute('aria-pressed') !== 'true'));
    b.dataset.i = i;
    return b;
  }));
  // No celular, um link que já traz a camada abre direto no mapa dela.
  estado.padrao = !porId.has(p.get('camada'));
  if (!estado.padrao && matchMedia('(max-width:820px)').matches) document.body.classList.add('ver-painel');
  mapa = L.map('mapa', { zoomSnap: 0.25, minZoom: 3 });
  mapa.attributionControl.setPrefix(false);
  mapa.createPane('contorno').style.cssText = 'z-index:450;pointer-events:none'; // acima da camada, que pode ser opaca
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, opacity: 0.55, attribution: '© colaboradores do OpenStreetMap' }).addTo(mapa);

  if (p.get('uf')) escolherUF(p.get('uf'));
  if (p.get('mun')) escolherMunicipio(terr.municipios.find((m) => m[2] === estado.uf?.sigla && m[0] === p.get('mun')));
  $('municipio').value = estado.municipio?.nome ?? '';
  for (const id of (p.get('marcadas') ?? '').split('.')) if (porId.has(id)) estado.marcadas.add(id);
  estado.ativa = estado.padrao ? 'biomas' : p.get('camada');
  if (!estado.padrao) estado.abertos.add(porId.get(estado.ativa).tema);
  enquadrar();
  ligarEventos();
  desenharLista();
  atualizar();
}

iniciar().catch((e) => {
  console.error(e);
  $('contagem').textContent = 'Não foi possível carregar o catálogo. Recarregue a página.';
});

// Conta a visita no GoatCounter. Vai só o endereço do site: nem o lugar, nem as camadas escolhidas.
// Se o serviço cair ou for bloqueado, a página segue normal. Cópias locais e navegadores automáticos não contam.
if (location.hostname === 'gil-pereiras.github.io' && !navigator.webdriver) {
  const visita = new Image();
  visita.referrerPolicy = 'origin';
  visita.src = `https://botaoshape.goatcounter.com/count?p=/bota-o-shape/&rnd=${Math.random().toString(36).slice(2)}`;
}
