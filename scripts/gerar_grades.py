#!/usr/bin/env python3
"""Gera docs/data/grades.json: folhas que existem no Topodata (INPE) e pastas dos municípios na FBDS.

Uso: python3 scripts/gerar_grades.py     (só biblioteca padrão; leva cerca de 1 minuto)
"""
import http.client, json, re, time, unicodedata, urllib.parse, urllib.request
from verificar import DADOS, inicio

STAC = "https://data.inpe.br/bdc/stac/v1/collections/topodata-1/items?limit=1000"
# Pastas com grafia diferente da do IBGE. Conferidas pelo código do município no nome dos arquivos.
OUTRA_GRAFIA = {
    "1400605": "SAO_LUIZ", "1708254": "FORTALEZA_DO_TABOCAO", "2306306": "ITAPAGE", "2400208": "ACU", "2401206": "ARES",
    "2401305": "AUGUSTO_SEVERO", "2800100": "AMPARO_DE_SAO_FRANCISCO", "2802601": "GRACHO_CARDOSO",
    "2922250": "MUQUEM_DE_SAO_FRANCISCO", "2928505": "SANTA_TERESINHA", "3105509": "BARAO_DE_MONTE_ALTO",
    "3122900": "DONA_EUSEBIA", "3165206": "SAO_THOME_DAS_LETRAS", "3516101": "FLORINIA",
    "3550001": "SAO_LUIS_DO_PARAITINGA", "5107008": "POXOREO",
}


def pasta(nome):
    """Mesma regra de nomePasta() em docs/js/nucleo.js."""
    s = unicodedata.normalize("NFD", nome).encode("ascii", "ignore").decode().upper().replace("'", "")
    return re.sub(r"[^A-Z0-9]+", "_", s)


def paginas(servidor, caminhos):
    """Lê várias páginas pela mesma conexão: o servidor da FBDS derruba quem abre uma por pedido."""
    proxy = urllib.parse.urlsplit(urllib.request.getproxies().get("https", ""))
    con = None
    for caminho in caminhos:
        for tentativa in range(6):
            try:
                if con is None:
                    con = http.client.HTTPSConnection(proxy.hostname or servidor, proxy.port or 443, timeout=40)
                    if proxy.hostname:
                        con.set_tunnel(servidor, 443)
                con.request("GET", caminho, headers={"User-Agent": "Mozilla/5.0 (verificador de links)"})
                r = con.getresponse()
                corpo = r.read().decode()
                if r.status != 200:
                    raise SystemExit(f"{servidor}{caminho}: {r.status}")
                yield corpo
                break
            except (OSError, http.client.HTTPException) as e:
                erro, con = e, None
                time.sleep(4)
        else:
            raise SystemExit(f"{servidor}{caminho}: {erro}")


def main():
    corpo, erro = inicio(STAC, 30_000_000)
    if erro:
        raise SystemExit(f"{STAC}: {erro}")
    folhas = json.loads(corpo)
    assert folhas["context"]["matched"] == len(folhas["features"]), "o catálogo do INPE passou a vir em páginas"
    terr = json.loads((DADOS / "territorios.json").read_text("utf-8"))
    faltam = []
    for uf, html in zip(terr["ufs"], paginas("geo.fbds.org.br", [f"/{u['sigla']}/" for u in terr["ufs"]])):
        existem = {urllib.parse.unquote(p) for p in re.findall(rf'href="/{uf["sigla"]}/([^/"]+)/"', html)}
        faltam += [m[0] for m in terr["municipios"] if m[2] == uf["sigla"] and OUTRA_GRAFIA.get(m[0], pasta(m[1])) not in existem]
    grades = {"topodata": sorted(x["id"] for x in folhas["features"]), "fbds": {"nomes": OUTRA_GRAFIA, "faltam": sorted(faltam)}}
    (DADOS / "grades.json").write_text(json.dumps(grades, ensure_ascii=False, separators=(",", ":")) + "\n", "utf-8")
    print(len(grades["topodata"]), "folhas do Topodata;", len(faltam), "municípios sem dados na FBDS:", *faltam[:12])


if __name__ == "__main__":
    main()
