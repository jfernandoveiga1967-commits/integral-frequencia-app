# Cenários de Teste e Verificação — Assistente Sofia (Function Calling)

Documento de referência e evidência dos cenários validados para a arquitetura da Assistente **Sofia** (exclusiva para Administradores) com 12 ferramentas de leitura e 4 de escrita/navegação, validação no servidor e auditoria antes/depois.

## Ferramentas Habilitadas

- **Leitura (12)**:
  1. `buscarAluno`
  2. `listarAlunosPorTurma`
  3. `listarAlunosInativos`
  4. `consultarChamada`
  5. `consultarPontoColaborador`
  6. `listarColaboradores`
  7. `consultarSaidasAntecipadas`
  8. `consultarFinanceiro`
  9. `consultarSemanario`
  10. `consultarAtribuicoes` (com suporte a snapshot histórico via `getQuadroAtribuicoesAtDate`)
  11. `consultarCardapio`
  12. `consultarEscala`
- **Escrita / UI (4)**:
  13. `registrarPresencaAluno` (mapeando `falta_justificada` para `status: 'justificado'` + `rawStatus: 'justificado'`)
  14. `registrarPontoColaborador` (com bloqueio anterior à `startDate` e recálculo automático de horas trabalhadas e saldo diário)
  15. `registrarSaidaAntecipada`
  16. `navegarParaTela` (disparando `CustomEvent('sofia-apply-screen-filters')` e `sessionStorage` para aplicação imediata sem reload)

---

## Matriz dos 10 Cenários Executados e Verificados

| # | Cenário | O que foi validado | Resultado Observado |
|---|---------|--------------------|---------------------|
| 1 | **Contexto Fixo `(a)->(e)`, `startDate` e Trava de Tokens** | Ordem estrita `(a) Data/Hora America/Sao_Paulo -> (b) Identidade Admin -> (c) Resumo Operacional do Dia -> (d) Catálogo Turmas/Módulos -> (e) Regras`; exclusão de colaboradores com `startDate` futura em `livroPontoHoje`; truncamento seguro quando payload excede `MAX_SUMMARY_CHARS`. | **PASS** — `Bruno Futuro` excluído; ordem `(a)->(b)->(c)->(d)->(e)` validada; `resumoTruncado=true` com `AVISO DE LIMITE DE CONTEXTO` no prompt. |
| 2 | **Consultas Históricas (Chamada & Atribuições)** | Leitura de chamada retroativa (`2026-11-10`, `Infantil 2`) e consulta de quadro de atribuições (`consultarAtribuicoes`). | **PASS** — `justificados=1`, `atribuicoes=12`. |
| 3 | **Desambiguação e Alvo Inexistente em Escritas** | Escrita com consulta ambígua (`"Lucas"` com 2 homônimos) e consulta sem correspondência (`"Aluno Inexistente XYZ"`). | **PASS** — Retorna `needsDisambiguation=true` com `2` candidatos e `0` gravações; aluno inexistente retorna `motivo: 'aluno_nao_encontrado'`. |
| 4 | **Honestidade em Consultas Vazias** | `consultarCardapio` em mês sem cardápio (`2099-01-15`) e `listarAlunosInativos` quando não há inativos. | **PASS** — `cadastrado=false`, `totalDias=0`; `total=0` sem alucinação. |
| 5 | **Confirmação de Sobrescrita & Auditoria Antes/Depois** | Tentativa de sobrescrever presença já lançada no dia exige `requer_confirmacao=true` expondo `valorAnterior` e `valorNovo` sem gravar; após `confirmado: true`, grava e persiste auditoria. | **PASS** — `valorAnterior.status='presente'`, `valorNovo.status='falta_justificada'`; após `confirmado: true`, grava `status='justificado'` e registra auditoria `origem='Sofia'`, `colecao='attendanceRecords'`, `valorAnterior` e `valorNovo`. |
| 6 | **Correlação Cruzada entre Ferramentas** | Encadeamento simultâneo de `consultarEscala`, `consultarPontoColaborador` e `listarColaboradores`. | **PASS** — `escalados=2`, `ponto=1`, `equipe=3`. |
| 7 | **Navegação com Filtros sem Reload (`navegarParaTela`)** | Resolução fuzzy de turma, acionamento dos callbacks de aba/turma/data, emissão de `sofia-apply-screen-filters` e persistência temporária via `consumePendingSofiaScreenFilter`. | **PASS** — `tab='frequencia'`, `turma='Infantil 2'`, `data='2026-12-01'`, evento emitido e filtros consumidos. |
| 8 | **Validação Estrita de Parâmetros (`validateSofiaToolCallParams`)** | Rejeição de data impossível (`2026-02-31`), horário inválido (`25:99`), enum de status inválido (`'atrasado'`) e ferramenta desconhecida (`'apagarTudo'`). | **PASS** — `4/4` entradas inválidas rejeitadas com mensagens explícitas. |
| 9 | **Barreira RBAC Não-Admin + Auditoria Negada** | Bloqueio de usuário com perfil `monitora` em `checkSofiaToolPermission` e `executeSofiaTool`, gravando `outcome: 'negado'`. | **PASS** — `motivo='sem_permissao'`, log registrado como `negado`. |
| 10 | **Callbacks de Estado React + Recálculo Ponto + Saída Antecipada** | Execução de `registrarPontoColaborador` (`08:00`–`14:30`, meta `360m`) recalculando horas trabalhadas e saldo, e `registrarSaidaAntecipada` (`15:20`). | **PASS** — `worked=6h30min` (`390` min), `saldo=+30m`; saída antecipada gravada com `status='saida_antecipada'`, `exitTime='15:20'`. |

---

## Verificações HTTP Reais no Servidor (`server.ts`)

- `GET /api/health` → `HTTP 200`
- `POST /api/sofia/chat` sem sessão admin → `HTTP 403` (`SOFIA_ADMIN_ONLY`)
- `POST /api/sofia/validate-tool` sem sessão admin → `HTTP 403`
- `POST /api/auth/session` (admin) → `HTTP 200` (`isAdmin: true`)
- `POST /api/sofia/validate-tool` com data inválida (`2026-02-31`) → `HTTP 400` (`INVALID_TOOL_PARAMS`)
- `POST /api/sofia/validate-tool` com ferramenta desconhecida (`apagarTudo`) → `HTTP 400` (`INVALID_TOOL_PARAMS`)
- `POST /api/sofia/validate-tool` com payload válido (`navegarParaTela`) → `HTTP 200` (`valid: true`)
- `GET /api/sofia/admin-status` autenticado → `HTTP 200` (`model: "gemini-4-hydrogen"`, `fallbackModel: "gemini-3.8-flash"`)
