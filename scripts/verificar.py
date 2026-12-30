#!/usr/bin/env python3
"""Testa os downloads do catálogo nos servidores oficiais e grava docs/data/status.json.

Uso: python3 scripts/verificar.py [id ...]     (só biblioteca padrão)
"""
import datetime, functools, json, pathlib, re, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

DADOS = pathlib.Path(__file__).resolve().parent.parent / "docs" / "data"
UF_TESTE = "TO"
MUNICIPIO_TESTE = "1721000"  # Palmas
GEOJSON = b'{"type":"FeatureCollection"'


def inicio(url, n=400, tentativas=3, dados=None):
    """Primeiros bytes da resposta: basta para reconhecer o formato sem baixar tudo."""
    if not url.startswith("http"):  # arquivo do próprio site
        arq = DADOS.parent / url
        return (arq.read_bytes()[:n], None) if arq.exists() else (b"", "arquivo não existe em docs/")
    for t in range(tentativas):
        try:
            req = urllib.request.Request(url, dados, headers={"User-Agent": "Mozilla/5.0 (verificador de links)"})
            with urllib.request.urlopen(req, timeout=40) as r:
                return r.read(n), None
        except Exception as e:  # rede, TLS, HTTP: tudo vira "não respondeu"
            erro = f"{type(e).__name__}: {e}"[:160]
            time.sleep(3 * (t + 1))  # o IBGE recusa (403) rajadas de pedidos; esperar resolve
    return b"", erro


def local(motivo):
    """Falha da rede de quem testa (certificado, proxy, bloqueio), que não diz se o link funciona.

    Conexão derrubada pode ser bloqueio ou serviço suspenso: confira no navegador.
    """
    return any(m in motivo for m in ("CERTIFICATE_VERIFY_FAILED", "Tunnel connection failed", "Connection reset", "UNEXPECTED_EOF"))


def principal(ogc):
    """Assinatura do formato oferecido no primeiro botão do site."""
    return GEOJSON if ogc.get("formatos", ["shp"])[0] == "geojson" else b"PK"


def wfs(ogc, **extra):
    p = dict(service="WFS", version="1.0.0", request="GetFeature", typeName=ogc["camada"],
             outputFormat="application/json" if principal(ogc) == GEOJSON else "SHAPE-ZIP", maxFeatures="1", **extra)
    if "campos" in ogc:
        p["propertyName"] = ",".join(ogc["campos"])
    return ogc["base"] + "?" + urllib.parse.urlencode(p)


def do_ano(c, ano):
    """Camada com uma tabela por ano: troca {ANO} no nome."""
    return {**c, "ogc": {**c["ogc"], "camada": c["ogc"]["camada"].replace("{ANO}", str(ano))}}


def testes(c, uf):
    anos = c.get("ogc", {}).get("anos")
    if anos:
        for ano in range(anos["de"], anos["ate"] + 1):
            yield f"download de {ano}", wfs(do_ano(c, ano)["ogc"]), principal(c["ogc"])
        c = do_ano(c, "ano_atual")
    if "ogc" in c:
        o = c["ogc"]
        yield "download", wfs(o), principal(c["ogc"])
        regra = o.get("uf")
        if regra:
            campo, modo = regra["campo"], regra["modo"]
            cql = {"contem": f"{campo} LIKE '%{uf['sigla']}%'", "codigo": f"{campo}='{uf['codigo']}'",
                   "nome_ou_sigla": f"{campo} IN ('{uf['nome'].upper()}','{uf['sigla']}')"}.get(modo, f"{campo}='{uf['sigla']}'")
            yield "recorte por UF", wfs(o, CQL_FILTER=cql), principal(c["ogc"])
        if "municipio" in o:
            campo, valor = o["municipio"]["campo"], MUNICIPIO_TESTE
            if o["municipio"].get("modo") == "nome":  # qualquer município que o órgão tenha mapeado
                valor = next(iter(mapeados()[c["id"]].values()))[0].replace("'", "''")
            yield "recorte por município", wfs(o, CQL_FILTER=f"{campo}='{valor}'"), principal(c["ogc"])
        yield "recorte por retângulo", wfs(o, bbox=",".join(map(str, uf["bbox"]))), principal(c["ogc"])
        if o.get("wms", True):
            yield "mapa", o["base"] + "?" + urllib.parse.urlencode(dict(
                service="WMS", version="1.1.1", request="GetMap", layers=o["camada"], styles="", srs="EPSG:3857",
                bbox="-5700000,-1500000,-5000000,-800000", width=64, height=64, format="image/png", transparent="true")), b"\x89PNG"
    if "wms" in c:
        yield "mapa", c["wms"]["base"] + "?" + urllib.parse.urlencode(dict(
            service="WMS", version="1.1.1", request="GetMap", layers=c["wms"]["camada"], styles="", srs="EPSG:3857",
            bbox="-5390000,-1170000,-5380000,-1160000", width=64, height=64, format="image/png", transparent="true")), b"\x89PNG"
    if "wcs" in c:
        yield "imagem de Palmas", c["wcs"]["base"] + "?" + urllib.parse.urlencode([
            ("service", "WCS"), ("version", "2.0.1"), ("request", "GetCoverage"), ("coverageId", c["wcs"]["camada"]),
            ("format", "image/geotiff"), ("subset", "Long(-48.35,-48.3)"), ("subset", "Lat(-10.2,-10.15)")]), (b"II*\0", b"MM\0*")
    if "cartas" in c:
        yield "carta de Palmas", f"https://rigeo.sgb.gov.br/handle/doc/{mapeados()[c['id']][MUNICIPIO_TESTE]}", (b"<!DOCTYPEhtml", b"<html")
    if "folhas" in c:
        yield "folha 10S48_", f"https://data.inpe.br/bdc/data/topodata/v001/10S/48_/10S48_{c['folhas']}.tif", (b"II*\0", b"MM\0*")
    for a in c.get("arquivos", []):
        assinatura = GEOJSON if c.get("formato") == "GeoJSON" else (b"PK", b"Rar!", b"SQLite", b"7z")
        yield a["rotulo"], a["url"].replace("{UF}", UF_TESTE), assinatura


@functools.cache
def mapeados():
    return json.loads((DADOS / "sgb.json").read_text("utf-8"))


@functools.cache
def limite_do_servidor(base):
    corpo, _ = inicio(f"{base}?service=WFS&version=2.0.0&request=GetCapabilities", n=30_000_000)
    m = re.search(rb'name="CountDefault">.{0,200}?<ows:DefaultValue>(\d+)', corpo, re.S)
    return int(m[1]) if m else None


def corte_silencioso(c):
    """O servidor entrega no máximo N feições por arquivo e não avisa. Confere se o catálogo sabe disso."""
    o = c["ogc"]
    limite = limite_do_servidor(o["base"])
    if not limite or o.get("exigeUF") or o.get("limite", limite + 1) <= limite:
        return None
    url = o["base"] + "?" + urllib.parse.urlencode(dict(
        service="WFS", version="1.1.0", request="GetFeature", typeName=o["camada"], resultType="hits"))
    m = re.search(rb'numberOfFeatures="(\d+)"', inicio(url, 3000)[0])
    if m and int(m[1]) > limite:
        return {"teste": "limite", "url": url, "motivo": f"{int(m[1])} feições, mas o servidor corta em {limite}. Defina ogc.limite e ogc.ordem."}


def pacote_fbds(c):
    """O pacote da FBDS sai por formulário. A assinatura do .tar fica no byte 257."""
    url = f"{c['pagina']}TO/PALMAS/{c['pasta']}/"
    dados = urllib.parse.urlencode({"action": "download", "as": "teste.tar", "type": "php-tar",
                                    "baseHref": urllib.parse.urlsplit(url).path, "hrefs": ""}).encode()
    corpo, erro = inicio(url, 600, dados=dados)
    if corpo[257:262] != b"ustar":
        return {"teste": "pacote de Palmas", "url": url, "motivo": erro or corpo[:160].decode("utf-8", "replace")}


def verificar(c, uf):
    falhas = []
    if "pasta" in c and (falha := pacote_fbds(c)):
        falhas.append(falha)
    suspensa = "suspensa" in c  # uma tentativa basta para saber se o serviço voltou
    if "ogc" in c and not suspensa and (corte := corte_silencioso(do_ano(c, "ano_atual"))):
        falhas.append(corte)
    for nome, url, assinatura in list(testes(c, uf))[:1 if suspensa else None]:
        corpo, erro = inicio(url, tentativas=1 if suspensa else 3)
        if not re.sub(rb'\s', b"", corpo).startswith(assinatura):
            falhas.append({"teste": nome, "url": url, "motivo": erro or corpo[:160].decode("utf-8", "replace")})
    situacao = "ok" if not falhas else "nao_testado" if all(local(f["motivo"]) for f in falhas) else "falha"
    return c["id"], {"situacao": situacao, "data": datetime.date.today().isoformat(), **({"falhas": falhas} if falhas else {})}


def main():
    cat = json.loads((DADOS / "catalogo.json").read_text("utf-8"))
    terr = json.loads((DADOS / "territorios.json").read_text("utf-8"))
    uf = next(u for u in terr["ufs"] if u["sigla"] == UF_TESTE)
    arq = DADOS / "status.json"
    status = json.loads(arq.read_text("utf-8")) if arq.exists() else {}
    alvo = [c for c in cat["camadas"] if not c.get("portal")]
    alvo = [c for c in alvo if not sys.argv[1:] or c["id"] in sys.argv[1:]]
    # Uma fila por servidor, com poucos pedidos simultâneos em cada: rápido sem sobrecarregar ninguém.
    filas = {}
    for c in alvo:
        endereco = c["ogc"]["base"] if "ogc" in c else c["arquivos"][0]["url"] if "arquivos" in c else c["pagina"]
        filas.setdefault(urllib.parse.urlsplit(endereco).netloc, []).append(c)

    def fila(camadas):
        if "ogc" in camadas[0] and "suspensa" not in camadas[0]:
            limite_do_servidor(camadas[0]["ogc"]["base"])  # a resposta do IBGE tem 8 MB: buscar uma vez só
        with ThreadPoolExecutor(4) as ex:
            for cid, r in ex.map(lambda c: verificar(c, uf), camadas):
                status[cid] = r
                linhas = [f"{r['situacao']:12} {cid}"]
                linhas += [f"       {f['teste']} | {f['motivo']}\n        {f['url']}".replace("\r", "") for f in r.get("falhas", [])]
                if r["situacao"] == "ok" and next(c for c in camadas if c["id"] == cid).get("suspensa"):
                    linhas.append("       voltou a funcionar: tire \"suspensa\" do catálogo")
                anos = next(c for c in camadas if c["id"] == cid).get("ogc", {}).get("anos")
                if anos and anos["ate"] < datetime.date.today().year - 1:
                    linhas.append(f"       o ano {anos['ate'] + 1} já fechou: atualize ogc.anos.ate no catálogo")
                print("\n".join(linhas), flush=True)

    with ThreadPoolExecutor(len(filas) or 1) as ex:
        list(ex.map(fila, filas.values()))
    ids = {c["id"] for c in cat["camadas"]}
    arq.write_text(json.dumps({k: v for k, v in sorted(status.items()) if k in ids}, ensure_ascii=False, indent=1) + "\n", "utf-8")
    conta = lambda x: sum(status[c["id"]]["situacao"] == x for c in alvo)
    print(f"\n{conta('ok')} ok, {conta('falha')} com falha, {conta('nao_testado')} sem teste possível daqui")
    return 1 if conta("falha") else 0


if __name__ == "__main__":
    sys.exit(main())
