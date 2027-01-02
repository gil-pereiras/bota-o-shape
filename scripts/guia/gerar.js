// Monta docs/guia-bota-o-shape.pdf a partir de guia.html e do catálogo. Uso: node scripts/guia/gerar.js
// Precisa do Playwright (com Chromium) e do pdftotext, que acha a página de cada capítulo para o sumário.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const raiz = path.join(__dirname, '../..');
const destino = path.join(raiz, 'docs/guia-bota-o-shape.pdf');
const cat = JSON.parse(fs.readFileSync(path.join(raiz, 'docs/data/catalogo.json'), 'utf8'));
const modelo = fs.readFileSync(path.join(__dirname, 'guia.html'), 'utf8');
const nome = (id) => cat.camadas.find((c) => c.id === id).nome;
const site = 'https://gil-pereiras.github.io/bota-o-shape/';

(async () => {
  const { referencia } = await import(path.join(raiz, 'docs/js/nucleo.js'));
  const usadas = [...new Set(cat.camadas.map((c) => c.fonte))];
  const solos = cat.camadas.find((c) => c.id === 'pedologia');
  const ref = referencia(solos, cat.fontes[solos.fonte]);
  const capitulos = [...modelo.matchAll(/<section id="(s\d+)"[^>]*>\s*<h2>(.*?)<\/h2>/g)].map(([, id, titulo]) => ({ id, titulo }));
  const valores = {
    SITE: site, SITE_CURTO: site.replace(/^https:\/\/|\/$/g, ''),
    MES: new Date().toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' }),
    CAMADAS: cat.camadas.length, FONTES: usadas.length, TEMAS: cat.temas.length,
    KITS: cat.kits.map((k) => `<tr><td>${k.nome}</td><td>${k.camadas.map(nome).join('; ')}</td></tr>`).join(''),
    LISTA_CAMADAS: cat.temas.map((t) => {
      const cs = cat.camadas.filter((c) => c.tema === t.id);
      const itens = cs.map((c) => `<li>${c.nome} <span>${cat.fontes[c.fonte].sigla}${c.suspensa ? ', fora do ar' : ''}</span></li>`);
      return `<div class="grupo"><h3 class="tema">${t.nome}<span>${cs.length}</span></h3><ul class="camadas">${itens.join('')}</ul></div>`;
    }).join(''),
    LISTA_FONTES: usadas.map((f) => `${cat.fontes[f].nome} (${cat.fontes[f].sigla})`).sort((a, b) => a.localeCompare(b, 'pt-BR')).join('; ') + '.',
    REFERENCIA: ref, ANO: new Date().getFullYear(), ACESSO: ref.match(/Acesso em: (.*)\.$/)[1],
  };
  const b = await chromium.launch();
  const p = await b.newPage();
  const temporario = path.join(__dirname, 'guia.tmp.html');
  const gerar = async (paginas) => {
    const sumario = capitulos.map((c, i) => `<li><a href="#${c.id}"><b>${i + 1}</b>${c.titulo}<i>${paginas[i] ?? '00'}</i></a></li>`).join('');
    fs.writeFileSync(temporario, modelo.replace(/\{\{(\w+)\}\}/g, (_, k) => (k === 'SUMARIO' ? sumario : valores[k])));
    await p.goto(`file://${temporario}`);
    await p.evaluate(() => document.fonts.ready);
    await p.pdf({ path: destino, preferCSSPageSize: true, printBackground: true, tagged: true, outline: true });
    return execFileSync('pdftotext', ['-layout', destino, '-'], { encoding: 'utf8' }).split('\f');
  };
  const achar = (textos) => capitulos.map((c) => textos.findIndex((t, i) => i > 1 && t.split('\n').some((l) => l.trim() === c.titulo)) + 1);
  try {
    const paginas = achar(await gerar([]));
    const conferidas = achar(await gerar(paginas));
    if (paginas.some((n) => !n) || String(paginas) !== String(conferidas)) throw new Error(`sumário não confere: ${paginas} / ${conferidas}`);
    console.log(path.relative(raiz, destino), 'pronto. Capítulos nas páginas', paginas.join(', '));
  } finally {
    fs.rmSync(temporario, { force: true });
    await b.close();
  }
})();
