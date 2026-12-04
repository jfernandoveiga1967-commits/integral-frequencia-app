# Validação da Etapa 1 — Módulo Transporte Escolar

Suíte automatizada executada via `npx tsx src/modules/transporte/tests/etapa1.test.ts`.
Arquitetura **100% gratuita**: zero chaves pagas, zero consumo de tokens de IA, geocodificação via OpenStreetMap / Nominatim no servidor e mapas em Leaflet + OpenStreetMap no front-end.

## Mecanismo de Autenticação Reutilizado
- **Mecanismo reutilizado**: sessão administrativa assinada por HMAC-SHA256 (`crescer_session` + `Bearer token`) emitida por `POST /api/auth/session` e validada no servidor pelo middleware `requireAdminSession` em `server.ts` (o mesmo utilizado pelas rotas `/api/sofia/*`).
- No front-end, a visibilidade da aba e do módulo é restrita por `isAdmin(currentUser)` (`src/utils/authUtils.ts`), usando `establishServerSession` e `getSofiaAuthHeaders` (`src/services/authSessionService.ts`).

## Resultados dos Cenários Obrigatórios

1. **Usuário sem perfil de Administrador/Coordenação bloqueado pelo servidor — APROVADO**
   - Requisição sem sessão em `GET /api/transporte/status` e `POST /api/transporte/geocodificar` retornou **HTTP 403**.
   - Autenticação com perfil não administrador (`thaisgriisoni@gmail.com`, `isAdmin: false`) também recebeu **HTTP 403** em ambos os endpoints.
   - Autenticação com perfil Administrador/Coordenação (`isAdmin: true`) recebeu **HTTP 200** em `/api/transporte/status`.

2. **Importação com linhas inválidas (relatório de erros e nada gravado sem confirmação) — APROVADO**
   - Planilha de teste com 5 linhas (2 válidas duplicadas entre si e 3 inválidas por nome ausente, turno inválido `"madrugada"` e CEP inválido `"123"`).
   - `analyzeImportRows` relatou exatamente os 3 erros com número de linha e motivo, detectou 1 conflito de duplicidade `nome+turma` e não executou nenhuma escrita antes da confirmação explícita.

3. **Endereço incompleto marcado como "pendente", sem coordenada inventada — APROVADO**
   - Endereço com número `s/n` foi classificado como `status: 'pendente'`, `lat: null`, `lng: null`, com `0` chamadas externas ao Nominatim.
   - Retorno aproximado do Nominatim sem `house_number` também foi rejeitado e mantido como `status: 'pendente'`, `lat: null`, `lng: null`.

4. **Endereço já localizado usa cache no Firestore sem nova consulta — APROVADO**
   - Primeira chamada para endereço completo válido gravou no cache e retornou `status: 'localizado'` (`fromCache: false`, 1 chamada Nominatim).
   - Segunda chamada para o mesmo endereço retornou `status: 'localizado'` e `fromCache: true`, mantendo `externalFetchCount = 1` (nenhuma nova requisição ao Nominatim).

5. **Ajuste manual do ponto (`ajustado_manual`) e auditoria com valor anterior e novo — APROVADO**
   - `adjustTransporteEnderecoManual` gravou em `transporte_enderecos` com `status: 'ajustado_manual'`, `lat: -22.9415`, `lng: -47.1021`.
   - Gravou evento em `transporte_auditoria` com `acao: 'AJUSTE_MANUAL_ENDERECO'`, `valorAnterior: { lat: null, lng: null, status: 'pendente' }` e `valorNovo: { lat: -22.9415, lng: -47.1021, status: 'ajustado_manual' }`.

6. **Indisponibilidade do Nominatim com aviso claro e sem gravar dados falsos — APROVADO**
   - Simulação de resposta `HTTP 503` retornou `status: 'pendente'`, `lat: null`, `lng: null`, `serviceUnavailable: true` e mensagem explícita informando a indisponibilidade sem inventar coordenadas.

7. **Isolamento total em relação ao Integral — APROVADO**
   - Contagens no Firestore antes e depois de importação e ajuste no módulo `transporte_*` permaneceram idênticas: `students = 676`, `attendanceRecords = 31912`, `mealReports = 4`.
   - Varredura estática em todos os arquivos de `src/modules/transporte/` confirmou zero referências às coleções ou serviços do Integral.
