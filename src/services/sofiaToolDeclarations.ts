/**
 * sofiaToolDeclarations.ts
 * Catálogo Único (Single Source of Truth) das Declarações de Funções da Assistente Sofia.
 * Exatamente 12 ferramentas de LEITURA e 4 ferramentas de ESCRITA/AÇÃO.
 * Compartilhado entre server.ts (Gemini Function Calling) e o cliente.
 * IMPORTANTE: Não importar bibliotecas de DOM/navegador neste arquivo para manter compatibilidade Node/Browser.
 */

export const SOFIA_FUNCTION_DECLARATIONS = [
  // =========================================================================
  // FERRAMENTAS DE LEITURA (12)
  // =========================================================================
  {
    name: 'buscarAluno',
    description:
      'Busca alunos pelo nome (completo ou parcial), com filtros opcionais de turma e situação cadastral. Use sempre antes de responder sobre um aluno ou para resolver alunoId antes de ações de escrita.',
    parameters: {
      type: 'OBJECT',
      properties: {
        nome: {
          type: 'STRING',
          description: 'Nome completo ou parcial do aluno.',
        },
        turma: {
          type: 'STRING',
          description: 'Nome opcional da turma para restringir a busca.',
        },
        situacao: {
          type: 'STRING',
          description: 'Situação cadastral opcional: ativo, inativo, cancelado ou todos (padrão: todos).',
          enum: ['ativo', 'inativo', 'cancelado', 'todos'],
        },
        pagina: {
          type: 'INTEGER',
          description: 'Página opcional para paginação (padrão: 1).',
        },
      },
      required: ['nome'],
    },
  },
  {
    name: 'listarAlunosPorTurma',
    description:
      'Lista todos os alunos de uma turma específica, com filtro opcional de situação cadastral e paginação.',
    parameters: {
      type: 'OBJECT',
      properties: {
        turma: {
          type: 'STRING',
          description: 'Nome da turma (ex: "Mini Maternal", "Maternal", "1º Ano Azul").',
        },
        situacao: {
          type: 'STRING',
          description: 'Situação cadastral opcional: ativo, inativo, cancelado ou todos (padrão: ativo).',
          enum: ['ativo', 'inativo', 'cancelado', 'todos'],
        },
        pagina: {
          type: 'INTEGER',
          description: 'Página opcional para paginação (padrão: 1).',
        },
      },
      required: ['turma'],
    },
  },
  {
    name: 'listarAlunosInativos',
    description:
      'Lista alunos inativos ou cancelados com data da inativação/cancelamento, turma, plano contratado e motivo (ex: Contrato Concluído, desistência, transferência).',
    parameters: {
      type: 'OBJECT',
      properties: {
        periodo: {
          type: 'STRING',
          description: 'Filtro opcional de período (ex: "2026-12", "2026", "mes_atual", ou YYYY-MM-DD..YYYY-MM-DD).',
        },
        turma: {
          type: 'STRING',
          description: 'Nome opcional da turma.',
        },
        pagina: {
          type: 'INTEGER',
          description: 'Página opcional para paginação (padrão: 1).',
        },
      },
    },
  },
  {
    name: 'consultarChamada',
    description:
      'Consulta os registros reais da chamada de frequência para qualquer data (YYYY-MM-DD), detalhando presentes, faltas, faltas justificadas, saídas antecipadas e pendentes por turma e nomes.',
    parameters: {
      type: 'OBJECT',
      properties: {
        data: {
          type: 'STRING',
          description: 'Data da chamada no formato obrigatório YYYY-MM-DD.',
        },
        turma: {
          type: 'STRING',
          description: 'Nome opcional da turma para filtrar.',
        },
        pagina: {
          type: 'INTEGER',
          description: 'Página opcional para listagens grandes (padrão: 1).',
        },
      },
      required: ['data'],
    },
  },
  {
    name: 'consultarPontoColaborador',
    description:
      'Consulta batidas do Livro Ponto, horas trabalhadas, intervalo e saldo de horas por período (dataInicio a dataFim em YYYY-MM-DD) de um colaborador específico ou de toda a equipe.',
    parameters: {
      type: 'OBJECT',
      properties: {
        colaborador: {
          type: 'STRING',
          description: 'Nome parcial/completo, e-mail ou ID do colaborador. Omita para consultar toda a equipe.',
        },
        dataInicio: {
          type: 'STRING',
          description: 'Data inicial no formato obrigatório YYYY-MM-DD.',
        },
        dataFim: {
          type: 'STRING',
          description: 'Data final no formato obrigatório YYYY-MM-DD.',
        },
        pagina: {
          type: 'INTEGER',
          description: 'Página opcional para paginação (padrão: 1).',
        },
      },
      required: ['dataInicio', 'dataFim'],
    },
  },
  {
    name: 'listarColaboradores',
    description:
      'Lista todos os colaboradores cadastrados (ativos, inativos/desligados ou todos) com ID, cargo, horário contratual, data de início/admissão (startDate), dias de escala e status. Use para resolver colaboradorId antes de registrar ponto.',
    parameters: {
      type: 'OBJECT',
      properties: {
        situacao: {
          type: 'STRING',
          description: 'Filtro opcional: ativo, inativo, desligado ou todos (padrão: ativo).',
          enum: ['ativo', 'inativo', 'desligado', 'todos'],
        },
        pagina: {
          type: 'INTEGER',
          description: 'Página opcional para paginação (padrão: 1).',
        },
      },
    },
  },
  {
    name: 'consultarSaidasAntecipadas',
    description:
      'Consulta saídas antecipadas registradas ou programadas em um intervalo de datas (YYYY-MM-DD a YYYY-MM-DD), com filtro opcional por turma.',
    parameters: {
      type: 'OBJECT',
      properties: {
        dataInicio: {
          type: 'STRING',
          description: 'Data inicial no formato obrigatório YYYY-MM-DD.',
        },
        dataFim: {
          type: 'STRING',
          description: 'Data final no formato obrigatório YYYY-MM-DD.',
        },
        turma: {
          type: 'STRING',
          description: 'Turma opcional.',
        },
        pagina: {
          type: 'INTEGER',
          description: 'Página opcional para paginação (padrão: 1).',
        },
      },
      required: ['dataInicio', 'dataFim'],
    },
  },
  {
    name: 'consultarFinanceiro',
    description:
      'Consulta o resumo financeiro do mês informado (receitas confirmadas, previstas, inadimplência, despesas operacionais e folha), com filtro opcional.',
    parameters: {
      type: 'OBJECT',
      properties: {
        mes: {
          type: 'STRING',
          description: 'Mês de referência em YYYY-MM (ex: "2026-12") ou nome do mês.',
        },
        filtro: {
          type: 'STRING',
          description: 'Filtro opcional: resumo, inadimplentes, em_dia, pendentes, despesas ou nome de aluno/categoria.',
        },
        pagina: {
          type: 'INTEGER',
          description: 'Página opcional para listas detalhadas (padrão: 1).',
        },
      },
      required: ['mes'],
    },
  },
  {
    name: 'consultarSemanario',
    description:
      'Consulta o planejamento do Semanário por data (YYYY-MM-DD) ou semana, com filtro opcional por turma.',
    parameters: {
      type: 'OBJECT',
      properties: {
        data: {
          type: 'STRING',
          description: 'Data opcional no formato YYYY-MM-DD.',
        },
        semana: {
          type: 'STRING',
          description: 'Identificador opcional da semana (ex: "2026-W49" ou segunda-feira YYYY-MM-DD da semana).',
        },
        turma: {
          type: 'STRING',
          description: 'Turma opcional.',
        },
        pagina: {
          type: 'INTEGER',
          description: 'Página opcional para listagens grandes (padrão: 1).',
        },
      },
    },
  },
  {
    name: 'consultarAtribuicoes',
    description:
      'Consulta o Quadro de Atribuições (monitora titular, assistente, ADI e turno de cada turma). Se a data (YYYY-MM-DD) for informada, consulta o snapshot histórico vigente naquela data.',
    parameters: {
      type: 'OBJECT',
      properties: {
        data: {
          type: 'STRING',
          description: 'Data opcional YYYY-MM-DD para consultar o snapshot histórico vigente naquela data.',
        },
      },
    },
  },
  {
    name: 'consultarCardapio',
    description:
      'Consulta o cardápio real cadastrado para uma data (YYYY-MM-DD) ou semana, retornando vazio explícito caso não exista cardápio cadastrado.',
    parameters: {
      type: 'OBJECT',
      properties: {
        data: {
          type: 'STRING',
          description: 'Data opcional no formato YYYY-MM-DD.',
        },
        semana: {
          type: 'STRING',
          description: 'Semana opcional (ex: "2026-W49" ou data inicial YYYY-MM-DD da semana).',
        },
      },
    },
  },
  {
    name: 'consultarEscala',
    description:
      'Consulta a escala prevista de colaboradores para uma data (YYYY-MM-DD), verificando dias autorizados, grade de oficinas e horário contratual, respeitando a startDate.',
    parameters: {
      type: 'OBJECT',
      properties: {
        data: {
          type: 'STRING',
          description: 'Data obrigatória no formato YYYY-MM-DD.',
        },
        colaborador: {
          type: 'STRING',
          description: 'Nome opcional ou ID do colaborador.',
        },
      },
      required: ['data'],
    },
  },

  // =========================================================================
  // FERRAMENTAS DE ESCRITA / AÇÃO (4)
  // =========================================================================
  {
    name: 'registrarPresencaAluno',
    description:
      'Registra ou atualiza presença, falta ou falta justificada de um aluno na chamada da data informada. SEMPRE resolva antes o alunoId exato via buscarAluno. Se já houver registro diferente na data, mostra valorAnterior vs valorNovo e exige confirmado: true.',
    parameters: {
      type: 'OBJECT',
      properties: {
        alunoId: {
          type: 'STRING',
          description: 'ID exato do aluno obtido via buscarAluno ou listarAlunosPorTurma.',
        },
        data: {
          type: 'STRING',
          description: 'Data no formato obrigatório YYYY-MM-DD.',
        },
        status: {
          type: 'STRING',
          description: 'Novo status na chamada.',
          enum: ['presente', 'falta', 'falta_justificada'],
        },
        observacao: {
          type: 'STRING',
          description: 'Observação ou justificativa opcional.',
        },
        confirmado: {
          type: 'BOOLEAN',
          description: 'Envie true somente após confirmação explícita do administrador (obrigatório em sobrescrita).',
        },
      },
      required: ['alunoId', 'data', 'status'],
    },
  },
  {
    name: 'registrarPontoColaborador',
    description:
      'Lança ou corrige marcações do Livro Ponto de um colaborador (entrada, saida, entrada2, saida2) recalculando horas trabalhadas e saldo. SEMPRE resolva antes o colaboradorId exato via listarColaboradores. Exige confirmado: true quando sobrescrever registro existente.',
    parameters: {
      type: 'OBJECT',
      properties: {
        colaboradorId: {
          type: 'STRING',
          description: 'ID exato do colaborador obtido via listarColaboradores.',
        },
        data: {
          type: 'STRING',
          description: 'Data no formato obrigatório YYYY-MM-DD.',
        },
        entrada: {
          type: 'STRING',
          description: 'Horário de entrada 1 (HH:mm).',
        },
        saida: {
          type: 'STRING',
          description: 'Horário de saída 1 / intervalo (HH:mm).',
        },
        entrada2: {
          type: 'STRING',
          description: 'Horário de retorno do intervalo (HH:mm).',
        },
        saida2: {
          type: 'STRING',
          description: 'Horário de saída final (HH:mm).',
        },
        justificativa: {
          type: 'STRING',
          description: 'Justificativa/observação opcional.',
        },
        confirmado: {
          type: 'BOOLEAN',
          description: 'Envie true somente após confirmação explícita do administrador quando houver sobrescrita.',
        },
      },
      required: ['colaboradorId', 'data'],
    },
  },
  {
    name: 'registrarSaidaAntecipada',
    description:
      'Registra uma saída antecipada autorizada para um aluno na data e horário informados. SEMPRE resolva antes o alunoId exato via buscarAluno. Se já houver registro prévio na data, pede confirmação mostrando valorAnterior vs valorNovo.',
    parameters: {
      type: 'OBJECT',
      properties: {
        alunoId: {
          type: 'STRING',
          description: 'ID exato do aluno obtido via buscarAluno.',
        },
        data: {
          type: 'STRING',
          description: 'Data no formato obrigatório YYYY-MM-DD.',
        },
        horario: {
          type: 'STRING',
          description: 'Horário autorizado da saída (HH:mm).',
        },
        responsavelAutorizado: {
          type: 'STRING',
          description: 'Nome do responsável autorizado pela retirada.',
        },
        confirmado: {
          type: 'BOOLEAN',
          description: 'Envie true somente após confirmação explícita do administrador em caso de sobrescrita.',
        },
      },
      required: ['alunoId', 'data', 'horario', 'responsavelAutorizado'],
    },
  },
  {
    name: 'navegarParaTela',
    description:
      'Abre imediatamente uma tela/aba do sistema e aplica filtros opcionais (nome, turma, situacao, data) sem recarregar a página.',
    parameters: {
      type: 'OBJECT',
      properties: {
        tela: {
          type: 'STRING',
          description: 'Nome da tela de destino: "Alunos e Turmas", "Livro Ponto", "Chamada de Frequência", "Semanário", "Financeiro", "Cardápio", "Atividades do Momento", "Relatórios", "Usuários" ou "Manual".',
        },
        filtros: {
          type: 'OBJECT',
          description: 'Filtros opcionais aplicados à tela aberta (ex: { nome, turma, situacao, data }).',
          properties: {
            nome: { type: 'STRING', description: 'Filtro textual por nome de aluno ou colaborador.' },
            turma: { type: 'STRING', description: 'Filtro por turma.' },
            situacao: { type: 'STRING', description: 'Filtro por situação (ex: ativos, inativos, todos, atrasados).' },
            data: { type: 'STRING', description: 'Filtro de data YYYY-MM-DD.' },
          },
        },
      },
      required: ['tela'],
    },
  },
] as const;
