#!/usr/bin/env python3
"""Gera docs/data/territorios.json (UFs e municípios com retângulo envolvente) da malha municipal do IBGE.

Uso: python3 scripts/gerar_territorios.py [caminho/BR_Municipios_2025.zip]
Sem argumento, baixa a malha do geoftp do IBGE (cerca de 200 MB). Só biblioteca padrão.
"""
import json, math, pathlib, struct, sys, tempfile, urllib.request, zipfile

ANO = 2025
URL = (f"https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/"
       f"municipio_{ANO}/Brasil/BR_Municipios_{ANO}.zip")
SAIDA = pathlib.Path(__file__).resolve().parent.parent / "docs" / "data" / "territorios.json"

LAGOAS = {"4300001", "4300002"}  # Lagoa Mirim e Lagoa dos Patos constam na malha, mas não são municípios


def ler_dbf(b):
    n, tam_cab, tam_reg = struct.unpack("<IHH", b[4:12])
    campos, p = [], 32
    while b[p] != 0x0D:
        campos.append((b[p:p + 11].split(b"\0")[0].decode("ascii"), b[p + 16]))
        p += 32
    for i in range(n):
        o, reg = tam_cab + i * tam_reg + 1, {}
        for nome, tam in campos:
            reg[nome] = b[o:o + tam].decode("utf-8").strip()
            o += tam
        yield reg


def ler_bboxes(b):
    p = 100
    while p < len(b):
        tam = struct.unpack(">i", b[p + 4:p + 8])[0] * 2
        yield struct.unpack("<4d", b[p + 12:p + 44])
        p += 8 + tam


def arredondar(b):  # para fora, para o retângulo nunca cortar o território
    return [math.floor(b[0] * 1e3) / 1e3, math.floor(b[1] * 1e3) / 1e3, math.ceil(b[2] * 1e3) / 1e3, math.ceil(b[3] * 1e3) / 1e3]


def main():
    if len(sys.argv) > 1:
        caminho = sys.argv[1]
    else:
        caminho = pathlib.Path(tempfile.mkdtemp()) / "municipios.zip"
        print("baixando", URL)
        urllib.request.urlretrieve(URL, caminho)
    z = zipfile.ZipFile(caminho)
    nome = lambda ext: next(n for n in z.namelist() if n.lower().endswith(ext))
    regs, caixas = list(ler_dbf(z.read(nome(".dbf")))), list(ler_bboxes(z.read(nome(".shp"))))
    assert len(regs) == len(caixas), "dbf e shp com tamanhos diferentes"
    ufs, municipios = {}, []
    for r, b in zip(regs, caixas):
        u = ufs.setdefault(r["CD_UF"], {"sigla": r["SIGLA_UF"], "codigo": r["CD_UF"], "nome": r["NM_UF"], "bbox": list(b)})
        c = u["bbox"]
        u["bbox"] = [min(c[0], b[0]), min(c[1], b[1]), max(c[2], b[2]), max(c[3], b[3])]
        if r["CD_MUN"] not in LAGOAS:
            municipios.append([r["CD_MUN"], r["NM_MUN"], r["SIGLA_UF"], arredondar(b)])
    for u in ufs.values():
        u["bbox"] = arredondar(u["bbox"])
    out = {"fonte": f"IBGE, Malha Municipal {ANO}", "ufs": sorted(ufs.values(), key=lambda u: u["nome"]), "municipios": municipios}
    SAIDA.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", "utf-8")
    print(len(ufs), "UFs,", len(municipios), "municípios")


if __name__ == "__main__":
    main()
