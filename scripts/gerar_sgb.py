#!/usr/bin/env python3
"""Gera docs/data/sgb.json: quais municípios o Serviço Geológico do Brasil (SGB) já mapeou.

Serve para o site avisar quando não há mapeamento, em vez de entregar um arquivo vazio.
- cartas-suscetibilidade: número da carta do município no RIGEO, o repositório do SGB;
- demais camadas: nome do município como o SGB escreve, que às vezes difere do IBGE.

Do RIGEO, lê só a lista de títulos (cerca de 10 pedidos, 40 segundos).
Uso: python3 scripts/gerar_sgb.py [lista.json]   (a lista, se informada, evita consultar o RIGEO)

O opendata.sgb.gov.br envia o certificado incompleto. Se der CERTIFICATE_VERIFY_FAILED, veja o README.
"""
import json
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

DADOS = Path(__file__).resolve().parent.parent / "docs" / "data"
BUSCA = "https://rigeo.sgb.gov.br/server/api/discover/search/objects?"
WFS = "https://opendata.sgb.gov.br/geoserver/ows?"
CAMADAS = {
    "risco-geologico": "gestao-territorial:risco_geologico",
    "suscetibilidade-enxurrada": "gestao-territorial:suscetibilidade_enxurrada",
    "suscetibilidade-corrida-massa": "gestao-territorial:suscetibilidade_corrida_de_massa",
}
# Nomes que o SGB escreve de outro jeito, conferidos um a um: (UF, nome no SGB) -> códigos do IBGE.
GRAFIAS = {
    ("SP", "aguas de prata"): ["3500402"],
    ("ES", "cachoeiro do itapemirim"): ["3201209"],
    ("PE", "camocim do sao felix"): ["2603504"],
    ("RO", "espigao do oeste"): ["1100098"],
    ("SC", "lauro mueller"): ["4209607"],
    ("SC", "passos de torres"): ["4212254"],
    ("TO", "peixes"): ["1716604"],
    ("SC", "presidente castelo branco"): ["4213906"],
    ("TO", "santa tereza"): ["1719004"],
    ("MG", "sao joao do munhuacu"): ["3162559"],
    ("MS", "corumba e ladario"): ["5003207", "5005202"],
    ("RN", "acu"): ["2400208"],
    ("SP", "sao luiz do paraitinga"): ["3550001"],
    ("MG", "barao de monte alto"): ["3105509"],
    ("MT", "santo antonio do leverger"): ["5107800"],
}


def simples(t):
    t = unicodedata.normalize("NFD", t).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", t).strip()


def baixar_lista():
    cartas, pagina, total = [], 0, 1
    while pagina < total:
        q = urllib.parse.urlencode({
            "query": 'title:("suscetibilidade a movimentos gravitacionais")',
            "dsoType": "ITEM", "size": 100, "page": pagina, "sort": "dc.title,ASC"})
        pedido = urllib.request.Request(BUSCA + q, headers={"Accept": "application/json", "User-Agent": "Mozilla/5.0 (db-shapes)"})
        r = json.load(urllib.request.urlopen(pedido, timeout=60))["_embedded"]["searchResult"]
        total = r["page"]["totalPages"]
        for o in r["_embedded"]["objects"]:
            i = o["_embedded"]["indexableObject"]
            valor = lambda k: (i["metadata"].get(k) or [{"value": ""}])[0]["value"]
            cartas.append([i["handle"], i["name"], valor("dc.type"), valor("dc.rights"), valor("dc.date.issued")])
        pagina += 1
        time.sleep(0.5)
    return cartas


def nomes_no_servico(camada):
    q = urllib.parse.urlencode({"service": "WFS", "version": "1.0.0", "request": "GetFeature", "typeName": camada,
                                "outputFormat": "application/json", "propertyName": "uf,municipio"})
    r = json.load(urllib.request.urlopen(WFS + q, timeout=60))
    return sorted({(f["properties"]["uf"], f["properties"]["municipio"]) for f in r["features"]})


def main():
    lista = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")) if len(sys.argv) > 1 else baixar_lista()
    municipios = json.loads((DADOS / "territorios.json").read_text(encoding="utf-8"))["municipios"]
    codigos = {(uf, simples(nome)): [codigo] for codigo, nome, uf, _ in municipios} | GRAFIAS
    saida, sobras, edicao = {"cartas-suscetibilidade": {}}, [], {}
    cartas = saida["cartas-suscetibilidade"]
    for handle, titulo, tipo, _, data, *_ in lista:
        if "geof" in simples(titulo) or tipo not in ("Map", "Mapa"):
            continue
        # "...: município de Palmas, TO" vira ("TO", "palmas")
        lugar = re.sub(r"^\s*munic[ií]pios?\s+d[eoa]s?\s+", "", titulo.rsplit(":", 1)[-1], flags=re.I)
        m = re.match(r"(.+?)[\s,.\-–/(]+([A-Z]{2})[).\s]*$", lugar.strip())
        achados = codigos.get((m[2], simples(m[1])), []) if m else []
        if not achados:
            sobras.append(("carta", titulo))
        for codigo in achados:
            if data >= edicao.get(codigo, ""):  # fica a edição mais nova
                edicao[codigo] = data
                cartas[codigo] = handle.split("/")[1]
    for cid, camada in CAMADAS.items():
        saida[cid] = {}
        for uf, nome in nomes_no_servico(camada):
            achados = codigos.get((uf, simples(nome)), [])
            if not achados:
                sobras.append((cid, uf, nome))
            for codigo in achados:
                saida[cid].setdefault(codigo, []).append(nome)
    for cid, itens in saida.items():
        saida[cid] = dict(sorted(itens.items()))
        print(f"{len(itens):5} municípios  {cid}")
    (DADOS / "sgb.json").write_text(json.dumps(saida, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(len(sobras), "nomes sem município no IBGE (inclua em GRAFIAS):")
    for s in sobras:
        print("  ", *s)


if __name__ == "__main__":
    main()
