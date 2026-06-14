# Barbearia Digital

Primeira versao funcional do sistema multiempresa para barbearias, usando:

- Frontend PWA em HTML, CSS e JavaScript
- API Node.js/Express
- Microsoft SQL Server local
- Autenticacao com JWT e senhas protegidas com bcrypt

## Executar

1. Abra um terminal nesta pasta.
2. Execute `npm.cmd install`.
3. Execute `npm.cmd run db:init`.
4. Execute `npm.cmd start`.
5. Abra `index.html` com o Live Server.

O Live Server serve as telas e a API fica em `http://localhost:3000`.

## Acessos iniciais

- Administrador: `admin@garagembarber.local`
- Senha: `Admin@123`
- Cliente de teste: `cliente@teste.local`
- Senha: `Cliente@123`
- Barbeiro: `joao@garagembarber.local`
- Senha: `Barbeiro@123`

Troque as senhas e o `JWT_SECRET` do arquivo `.env` antes de publicar.

## Banco

O inicializador cria o banco `BarbeariaDigital` na instancia padrao `localhost`.
As tabelas usam `BarbeariaId`, permitindo atender varias barbearias com o mesmo codigo.

Para testar a API com o servidor ligado:

```powershell
npm.cmd run test:api
```
