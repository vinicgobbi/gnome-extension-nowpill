# Como contribuir

O Now Pill é uma extensão para o GNOME Shell 50 e 51, escrita em GJS. Não há etapa de build.

## Fluxo

1. Crie uma branch a partir da `development`, uma por issue.
2. Abra um PR para a `development`, também um por issue.
3. Escreva as mensagens no padrão [Conventional Commits](https://www.conventionalcommits.org/pt-br/v1.0.0/), em português, no imperativo e sem co-autor. Exemplo: `fix(art): recusa endereços de túnel`.

Não faça push nem abra PR para a `main`: tudo o que entra nela passa pelo workflow de release, que pode publicar uma versão nova.

## Verificações gerais

Todo PR precisa passar por estas verificações:

```bash
make test       # testes do modelo
make schemas    # compila o schema das configurações
make styles     # recria o stylesheet-light.css e o stylesheet-dark.css
git status --short
```

Depois de `make styles`, o `stylesheet-light.css` e o `stylesheet-dark.css` só podem aparecer alterados se o `stylesheet.css` também mudou. Nesse caso, inclua os três no commit.

Verifique também a sintaxe de todos os arquivos JavaScript. O comando não deve mostrar nada:

```bash
git ls-files '*.js' | while read -r f; do
  node --check --input-type=module < "$f" || echo "erro em $f"
done
```

## Teste no GNOME Shell

`make nested` abre um GNOME Shell em uma janela, com a extensão ativa e configurações próprias. Nada do que acontece ali afeta a sua sessão. Teste nele o que a mudança altera e confira se a saída do terminal não traz erros da extensão.

- O comando precisa do `mutter-devkit`. No Ubuntu, ele vem no pacote `mutter-dev-bin`.
- Rode scripts, `gdbus` e players em um terminal aberto dentro dessa janela. Os de fora falam com a sua sessão normal.
- Cada execução recomeça do zero: as configurações da anterior são apagadas.

## Arquivos que não se editam à mão

| Arquivo | Quem altera |
| --- | --- |
| `CHANGELOG.md` | o workflow de release |
| `version-name`, no `metadata.json` | o workflow de release |
| `stylesheet-light.css` e `stylesheet-dark.css` | `make styles`, a partir do `stylesheet.css` |
