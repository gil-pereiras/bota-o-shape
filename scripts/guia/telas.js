// Fotografa o site para o guia em PDF. Uso: node scripts/guia/telas.js http://127.0.0.1:8135/
const { chromium, devices } = require('playwright');
const [, , site] = process.argv;
const destino = `${__dirname}/img/`;

// Bolinha numerada sobre um elemento. `lado` diz em que canto dele ela fica.
const marcar = (pagina, marcas) => pagina.evaluate((ms) => {
  document.querySelectorAll('.marca-guia').forEach((m) => m.remove());
  for (const [n, seletor, lado] of ms) {
    const r = document.querySelector(seletor).getBoundingClientRect();
    const b = document.createElement('div');
    b.className = 'marca-guia';
    b.textContent = n;
    const x = lado === 'direita' ? r.right : lado === 'centro' ? r.left + r.width / 2 : r.left;
    const y = lado === 'centro' ? r.top + r.height / 2 : r.top;
    b.style.cssText = `position:fixed;left:${x - 14}px;top:${y - 14}px;width:28px;height:28px;border-radius:50%;background:#c2410c;color:#fff;font:600 17px/28px Barlow;text-align:center;box-shadow:0 0 0 3px #fff;z-index:99`;
    (document.querySelector('dialog[open]') ?? document.body).append(b);
  }
}, marcas);

(async () => {
  const b = await chromium.launch({ proxy: process.env.HTTPS_PROXY && { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1' } });
  const abrir = async (opcoes, hash, esperaMapa = true) => {
    const c = await b.newContext({ deviceScaleFactor: 2, ...opcoes });
    const p = await c.newPage();
    await p.goto(site + hash);
    await p.waitForSelector('#lista .tema', { state: 'attached' });
    await p.evaluate(() => document.fonts.ready);
    if (esperaMapa) await p.waitForTimeout(9000);
    return p;
  };
  const pc = { viewport: { width: 1280, height: 720 } };
  const cel = { ...devices['Pixel 7'], viewport: { width: 360, height: 680 }, deviceScaleFactor: 2 };
  const foto = (p, nome, opcoes = {}) => p.screenshot({ path: `${destino}${nome}.jpg`, type: 'jpeg', quality: 82, ...opcoes });

  await Promise.all([
    (async () => { // tela principal, com os passos
      const p = await abrir(pc, '#camada=pedologia&uf=TO&mun=1721000');
      await p.locator('.camada.ativa').scrollIntoViewIfNeeded();
      await marcar(p, [[1, '#uf', 'direita'], [2, '.camada.ativa', 'direita'], [3, '#mapa', 'centro'], [4, '.baixar a', 'esquerda'], [5, '#detalhe > button', 'direita']]);
      await foto(p, 'pc');
      await p.locator('#detalhe > button').click();
      await p.evaluate(() => document.querySelectorAll('.marca-guia').forEach((m) => m.remove()));
      await foto(p, 'sobre', { clip: await p.locator('#sobre').boundingBox() });
    })(),
    (async () => { // conjunto pronto
      const p = await abrir(pc, '#uf=TO&mun=1721000', false);
      await p.locator('.kits summary').click();
      await p.getByRole('button', { name: 'Restrições para licenciamento' }).click();
      await p.click('#abrir-pacote');
      await p.waitForTimeout(3000);
      await foto(p, 'pacote', { clip: await p.locator('#pacote').boundingBox() });
    })(),
    (async () => { // celular: lista
      const p = await abrir(cel, '#uf=TO&mun=1721000', false);
      await p.locator('#lista .tema', { hasText: 'Meio físico' }).locator('summary').click();
      await p.locator('#lista .tema', { hasText: 'Meio físico' }).locator('summary').evaluate((s) => scrollTo(0, s.getBoundingClientRect().top + scrollY - 250));
      await p.mouse.move(0, 0);
      await p.waitForTimeout(600);
      await foto(p, 'cel-lista');
    })(),
    (async () => { // celular: mapa
      const p = await abrir(cel, '#camada=pedologia&uf=TO&mun=1721000');
      await foto(p, 'cel-mapa');
    })(),
  ]);
  await b.close();
})();
