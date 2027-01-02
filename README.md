# Bóta o Shape

**Site: https://gil-pereiras.github.io/bota-o-shape/**

Catálogo dos shapefiles oficiais mais usados em mapas ambientais no Brasil, para consultores e estudantes. A pessoa escolhe o estado ou o município, vê a camada no mapa, baixa o arquivo já recortado e copia a referência em ABNT.

Cada botão de download aponta para o servidor do órgão responsável (IBGE, ANA, MMA, ICMBio, INPE, Iphan, Funai, ANM, Ibama, Embrapa, MapBiomas, FBDS, CIGMA e Governo do Tocantins), então o arquivo é sempre o que está publicado lá. A única cópia guardada aqui é `docs/dados/ucs_naturatins.zip`, um recorte do cadastro nacional do MMA com as UCs geridas pelo Naturatins.

## Usar no computador

```
cd docs
python3 -m http.server 8000
```

Abra http://localhost:8000. Não há instalação nem etapa de compilação.

## Publicar no GitHub Pages

No repositório: Settings, Pages, "Deploy from a branch", escolha o branch e a pasta `/docs`.

## Como está organizado

| Arquivo | Conteúdo |
| --- | --- |
| `docs/data/catalogo.json` | Camadas, temas, conjuntos prontos e fontes |
| `docs/data/territorios.json` | Estados e municípios com o retângulo envolvente (gerado) |
| `docs/data/status.json` | Resultado do último teste de cada link (gerado) |
| `docs/dados/ucs_naturatins.zip` | UCs geridas pelo Naturatins (gerado) |
| `docs/js/nucleo.js` | Busca, montagem dos links e referência ABNT |
| `docs/js/app.js` | Interface e mapa |
| `scripts/versao.py` | Marca a versão dos arquivos no `index.html`; rode antes de cada commit que mude `docs/` |
| `scripts/verificar.py` | Testa todos os downloads nos servidores oficiais |
| `scripts/gerar_sgb.py` | Refaz `sgb.json`, a lista de municípios que o Serviço Geológico já mapeou |
| `scripts/gerar_territorios.py` | Refaz `territorios.json` a partir da malha do IBGE |
| `scripts/gerar_ucs_naturatins.py` | Refaz o recorte das UCs do Naturatins a partir do CNUC |

## Adicionar uma camada

Inclua um item em `camadas`, no `catalogo.json`. Se o órgão tem GeoServer, use `ogc`, que dá recorte e prévia no mapa:

```json
{
  "id": "biomas", "nome": "Biomas", "tema": "biotico", "fonte": "ibge",
  "geometria": "poligono", "cor": "#3c8d4e",
  "descricao": "Limites dos seis biomas brasileiros.",
  "pagina": "https://...",
  "ogc": { "base": "https://.../geoserver/ows", "camada": "CREN:lm_bioma_250" }
}
```

- `ogc.uf` informa o campo de estado e como ele é preenchido: `igual` (TO), `contem` (TO,MA), `codigo` (17) ou `nome_ou_sigla`. Sem ele, o recorte usa o retângulo do estado.
- `ogc.limite` e `ogc.ordem` (campo identificador) dividem o download em partes quando o servidor corta o arquivo. O INPE, por exemplo, entrega no máximo 50.000 polígonos e não avisa. O `verificar.py` acusa quando falta essa configuração.
- `ogc.anos` (`de`, `ate`) é para serviços com uma tabela por ano, como os focos de calor. `{ANO}` no nome da camada é trocado pelo ano ou por `ano_atual`. Enquanto o ano que fechou não sai, a página abre no último publicado. Quando ele sair, aumente `ate`: o `verificar.py` lembra disso.
- `ogc.exigeUF: true` só libera o download com um estado escolhido, para bases que passam do limite do servidor no Brasil inteiro.
- `folhas` (`ZN`, `SN`...) é o produto do Topodata: o site mostra só as folhas que cobrem o recorte.
- `pasta` é o tema da FBDS, que separa os arquivos por município.
- `ogc.municipio` com `modo: "nome"` filtra pelo nome do município, na grafia guardada em `data/sgb.json`. Onde o órgão não mapeou nada, o site avisa em vez de entregar um arquivo vazio.
- `cartas: true` leva à página da carta do município no RIGEO. `wms` dá a prévia no mapa quando o órgão não libera o download pelo serviço.
- `ogc.coresOficiais: true` mantém no mapa as cores do órgão, para camadas em que a cor separa classes.
- `wcs` é para imagens (GeoTIFF) publicadas em GeoServer: o servidor recorta pelo retângulo do município. Use com `wms`, para a prévia.
- `arquivos` serve para links diretos. `{UF}` no endereço é trocado pela sigla do estado.
- `estado: "TO"` marca camadas que só cobrem um estado: o arquivo vem inteiro, sem filtro, e o site avisa quando outro estado está escolhido.
- `ogc.campos` limita as colunas do arquivo. É usado para deixar de fora nome e endereço de pessoas.
- `suspensa: "motivo"` tira os botões de download e a prévia de uma camada cujo serviço saiu do ar.
- `portal: true` é para dados que só saem pelo site do órgão. Com `acessos`, a camada mostra vários links (plataforma, pasta, cores para o QGIS).
- `geometria: "imagem"` é para raster (GeoTIFF), como o MapBiomas. Use `resolucao` no lugar de `escala`.
- `pesado: true` evita pedir a prévia do Brasil inteiro.

Depois rode:

```
node --test testes/*.test.mjs
python3 scripts/verificar.py biomas
```

## Manutenção

Órgãos públicos mudam endereços sem aviso. Rode `python3 scripts/verificar.py` de tempos em tempos (leva cerca de dois minutos) e corrija o que falhar. Quando trocar o arquivo do CNUC na camada `ucs`, rode também `python3 scripts/gerar_ucs_naturatins.py` e atualize a data da camada `ucs-naturatins`. O link das UCs federais do ICMBio tem a data no nome do arquivo e muda a cada atualização.

## Guia em PDF

O ícone "?" do rodapé abre `docs/guia-bota-o-shape.pdf`. O texto fica em `scripts/guia/guia.html`; as quantidades, os temas e as instituições vêm do catálogo. Depois de mudar o texto, o catálogo ou o visual do site:

```
(cd docs && python3 -m http.server 8135)          # em outra janela
node scripts/guia/telas.js http://127.0.0.1:8135/  # só se o visual mudou
node scripts/guia/gerar.js
```

Precisa do Playwright com Chromium e do `pdftotext`. Aumente o `?n=` do link em `docs/index.html`, para o navegador não abrir o PDF antigo.

## Contador de visitas

O fim de `docs/js/app.js` avisa o GoatCounter (`botaoshape.goatcounter.com`) quando a página abre. Não usa cookies nem programa de terceiros: é um pedido de imagem só com o endereço do site, sem estado, município ou camadas. O painel pede a senha do Gil.

## Limites conhecidos

- O recorte por retângulo traz feições vizinhas. O corte exato é feito no QGIS.
- O MapBiomas distribui imagens por uma pasta no Google Drive e pela plataforma dele, que recorta por município. O `verificar.py` não testa esses links.
- As camadas da CIGMA (Tocantins) vêm em GeoJSON do Tocantins inteiro. São os arquivos que alimentam os mapas do portal, então os endereços podem mudar.
- O servidor de focos de calor do INPE erra cerca de metade dos pedidos de shapefile, ao acaso (teste de 30/12/2026). Por isso essas camadas oferecem o GeoJSON primeiro, com `ogc.formatos`.
- `docs/data/grades.json` guarda as folhas do Topodata e os municípios sem dados na FBDS. Para atualizar: `python3 scripts/gerar_grades.py`.
- A FBDS entrega a pasta do município em `.tar` e derruba pedidos em sequência. O `verificar.py` testa só Palmas.
- CAR e cavernas (CANIE) só saem pelo site do órgão. O catálogo leva até a página certa.
- Os servidores da Funai e do Serviço Geológico (`opendata.sgb.gov.br`) enviam o certificado incompleto. Navegadores costumam contornar isso; os scripts, não. Para testá-los, baixe o certificado intermediário no endereço "CA Issuers" do próprio certificado, confira com `openssl verify`, junte ao arquivo de certificados do sistema e aponte `SSL_CERT_FILE` para o resultado. Nunca desligue a verificação.
- O SGB mostra no mapa a suscetibilidade a deslizamento e inundação, mas não libera o download pelo serviço (30/12/2026). Por isso a camada leva à carta de cada município.
- As áreas de risco geológico do SGB têm licença CC BY-NC 4.0, que não permite uso comercial. O campo `aviso` do catálogo mostra isso em destaque em “Sobre a camada”; `licenca` entra na ficha.
- O SGB não informa a licença dos poços (SIAGAS), das bacias suscetíveis a enxurrada e a corrida de massa (conferido em 01/01/2027) nem da geologia do Tocantins (02/01/2027). As quatro levam `aviso`.
- Erodibilidade e água disponível nos solos, da Embrapa, têm licença CC BY-NC, que não permite uso comercial (conferido em 02/01/2027). Levam `aviso`. Ocorrências minerais está como domínio público no catálogo do SGB.
- O arquivo de estações da ANA vem do Brasil inteiro, sem prévia no mapa, e inclui estações desativadas.
- Aquíferos, infiltração e vulnerabilidade do Tocantins têm licença CC BY 4.0 (conferido em 01/01/2027). A ficha própria da vulnerabilidade (840) não abre; a licença vem do mapa completo do SGB (841), que inclui a camada.
- O Geoportal da SEPLAN-TO está suspenso por um incidente de segurança (aviso visto em 30/12/2026). As camadas `ucs-to-100mil` e `massas-dagua-to` ficam sem download até ele voltar. O `verificar.py` avisa quando isso acontecer; confira também em um computador no Brasil.

## Licenças

Os dados pertencem aos órgãos de origem e seguem as licenças deles. O logotipo (`docs/img/logo.svg`) foi desenhado do zero para o projeto. O site inclui Leaflet (BSD 2-Clause) e a fonte Barlow (SIL OFL), com as licenças em `docs/vendor`.
