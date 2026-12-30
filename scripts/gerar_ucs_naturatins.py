#!/usr/bin/env python3
"""Separa do shapefile nacional do CNUC as unidades de conservação geridas pelo Naturatins.

Uso: python3 scripts/gerar_ucs_naturatins.py [cnuc.zip]     (só biblioteca padrão)

Sem argumento, baixa a primeira edição listada na camada "ucs" do catálogo. Os registros são
copiados byte a byte: geometria e atributos ficam iguais aos publicados pelo MMA.
"""
import io, json, pathlib, struct, sys, urllib.request, zipfile

DOCS = pathlib.Path(__file__).resolve().parent.parent / "docs"
SAIDA = DOCS / "dados" / "ucs_naturatins.zip"
GESTOR = "INSTITUTO NATUREZA DO TOCANTINS"
DATA_FIXA = (2025, 8, 1, 0, 0, 0)  # o zip só muda quando os dados mudam


def ler_dbf(b):
    n, inicio, tam = struct.unpack("<IHH", b[4:12])
    campos, p, pos = {}, 32, 1
    while b[p] != 0x0D:
        nome = b[p:p + 11].split(b"\0")[0].decode()
        campos[nome] = (pos, b[p + 16])
        pos += b[p + 16]
        p += 32
    registros = [b[inicio + i * tam:inicio + (i + 1) * tam] for i in range(n)]
    valor = lambda r, c: r[campos[c][0]:campos[c][0] + campos[c][1]].decode("utf-8", "replace").strip()
    return b[:inicio], registros, valor


def main():
    if sys.argv[1:]:
        bruto = pathlib.Path(sys.argv[1]).read_bytes()
    else:
        cat = json.loads((DOCS / "data" / "catalogo.json").read_text("utf-8"))
        url = next(c for c in cat["camadas"] if c["id"] == "ucs")["arquivos"][0]["url"]
        with urllib.request.urlopen(url, timeout=180) as r:
            bruto = r.read()
    z = zipfile.ZipFile(io.BytesIO(bruto))
    base = next(n for n in z.namelist() if n.endswith(".shp") and "pontos" not in n)[:-4]
    shp, shx, dbf = (z.read(base + e) for e in (".shp", ".shx", ".dbf"))
    cabecalho, registros, valor = ler_dbf(dbf)
    escolhidos = [i for i, r in enumerate(registros) if valor(r, "org_gestor").startswith(GESTOR)]
    if not escolhidos:
        sys.exit("Nenhuma UC do Naturatins encontrada: o formato do CNUC mudou?")

    corpo, indice, caixas, pos = b"", b"", [], 50  # posições em palavras de 16 bits, como manda o formato
    for novo, i in enumerate(escolhidos, 1):
        ini, tam = struct.unpack(">ii", shx[100 + 8 * i:108 + 8 * i])
        conteudo = shp[ini * 2 + 8:ini * 2 + 8 + tam * 2]
        if struct.unpack("<i", conteudo[:4])[0]:  # 0 = sem geometria
            caixas.append(struct.unpack("<4d", conteudo[4:36]))
        corpo += struct.pack(">ii", novo, tam) + conteudo
        indice += struct.pack(">ii", pos, tam)
        pos += 4 + tam
    caixa = [min(c[0] for c in caixas), min(c[1] for c in caixas), max(c[2] for c in caixas), max(c[3] for c in caixas)]
    topo = lambda palavras: shp[:24] + struct.pack(">i", palavras) + shp[28:36] + struct.pack("<4d", *caixa) + shp[68:100]

    partes = {
        ".shp": topo(pos) + corpo,
        ".shx": topo(50 + len(indice) // 2) + indice,
        ".dbf": cabecalho[:4] + struct.pack("<I", len(escolhidos)) + cabecalho[8:] + b"".join(registros[i] for i in escolhidos) + b"\x1a",
        ".prj": z.read(base + ".prj"),
        ".cpg": z.read(base + ".cpg"),
    }
    SAIDA.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(SAIDA, "w") as s:
        for ext, dados in partes.items():
            s.writestr(zipfile.ZipInfo("ucs_naturatins" + ext, DATA_FIXA), dados, zipfile.ZIP_DEFLATED)
    for i in escolhidos:
        print(valor(registros[i], "cd_cnuc"), valor(registros[i], "nome_uc"))
    print(f"{len(escolhidos)} UCs em {SAIDA.relative_to(DOCS.parent)} ({SAIDA.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
