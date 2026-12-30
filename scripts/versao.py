"""Põe no index.html a versão atual dos arquivos do site e a data da atualização, no rodapé. Rode antes de cada commit que mude docs/.

O navegador guarda os arquivos por 10 minutos. Sem a versão no endereço, quem já tinha a página
aberta recebe o texto novo com o visual ou o código antigo.
"""
import hashlib
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

DOCS = Path(__file__).resolve().parent.parent / "docs"


def versao():
    h = hashlib.sha256()
    for f in sorted([*DOCS.glob("css/*"), *DOCS.glob("js/*"), *DOCS.glob("data/*")]):
        h.update(f.read_bytes())
    return h.hexdigest()[:10]


if __name__ == "__main__":
    pagina = DOCS / "index.html"
    texto = pagina.read_text(encoding="utf-8")
    novo = re.sub(r"\?v=\w+", f"?v={versao()}", texto)
    if novo != texto:
        hoje = datetime.now(timezone(timedelta(hours=-3)))  # Brasília
        novo = re.sub(r"<time .*?</time>", f'<time datetime="{hoje:%Y-%m-%d}">{hoje:%d/%m/%Y}</time>', novo)
        novo = re.sub(r"© \d{4}", f"© {hoje:%Y}", novo)
    pagina.write_text(novo, encoding="utf-8")
    print(versao(), "atualizada" if novo != texto else "já estava em dia")
