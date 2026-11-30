import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  RefreshCw,
  Edit3,
  Trash2,
  Copy,
  ChevronDown,
  Calendar,
  BookMarked,
} from 'lucide-react';
import { SemanarioPlan, SemanarioStatus, Student } from '../../types';
import {
  getCategoryBadgeStyle,
  getStatusStyle,
  isPlanContentFilled,
  isReforcoActivity,
  inferTurnoFromTimeSlot,
  isDateInVacationPeriod,
} from '../../utils/semanarioUtils';

interface SemanarioCardProps {
  plan: SemanarioPlan;
  reforcoStudents?: Student[];
  onEdit: (plan: SemanarioPlan) => void;
  onDelete: (planId: string, plan?: SemanarioPlan) => void;
  onDuplicate: (plan: SemanarioPlan) => void;
  onStatusChange: (planId: string, newStatus: SemanarioStatus, reason?: string) => void;
  onRegenerateWithAI?: (plan: SemanarioPlan) => void;
  isCoordinator?: boolean;
}

const DAY_LABELS: Record<string, string> = {
  segunda: 'Segunda-feira',
  terca: 'Terça-feira',
  quarta: 'Quarta-feira',
  quinta: 'Quinta-feira',
  sexta: 'Sexta-feira',
};

export const SemanarioCard: React.FC<SemanarioCardProps> = ({
  plan,
  reforcoStudents = [],
  onEdit,
  onDelete,
  onDuplicate,
  onStatusChange,
  isCoordinator = true,
}) => {
  const [showStatusMenu, setShowStatusMenu] = useState(false);

  const categoryStyle = getCategoryBadgeStyle(plan.category);
  const statusStyle = getStatusStyle(plan.status);
  const dayLabel = DAY_LABELS[plan.dayOfWeek] || plan.dayOfWeek || 'Dia';
  const isVacationPlan = Boolean(
    plan.isCursoFerias || isDateInVacationPeriod(plan.date) || (plan.id && plan.id.startsWith('plan_ferias_'))
  );
  const cleanedTimeSlot = (plan.timeSlot || '').trim();
  const hasTimeSlot = Boolean(cleanedTimeSlot && cleanedTimeSlot !== '-');
  const effectiveTurno =
    plan.turno ||
    (isVacationPlan
      ? plan.id?.includes('_tarde_')
        ? 'tarde'
        : hasTimeSlot
        ? inferTurnoFromTimeSlot(cleanedTimeSlot)
        : 'manha'
      : undefined);

  const adiLabel = (plan.adiResponsible || '').trim();
  const monitorsLabel = (plan.monitors || '').trim();
  const hasResponsible = Boolean(adiLabel || monitorsLabel);

  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md hover:border-indigo-300 transition-all duration-200 flex flex-col justify-between overflow-hidden group">
      {/* Top Section: Category Badge, Shift & Time */}
      <div className="p-4 pb-3 border-b border-slate-100 bg-slate-50/50">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          {/* Category Badge */}
          <span
            className={`inline-flex items-center space-x-1.5 px-3 py-1 rounded-xl text-xs font-extrabold border shadow-2xs ${categoryStyle.bg} ${categoryStyle.text} ${categoryStyle.border}`}
          >
            <span className={`w-2 h-2 rounded-full ${categoryStyle.dot}`} />
            <span>{plan.category}</span>
          </span>

          <div className="flex items-center gap-1.5 flex-wrap">
            {effectiveTurno && (
              <span
                className={`inline-flex items-center px-2 py-1 rounded-xl text-[10px] font-black border ${
                  effectiveTurno === 'manha'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                }`}
              >
                {effectiveTurno === 'manha' ? '☀️ Manhã' : '🌤️ Tarde'}
              </span>
            )}

            {/* Time Slot - exibido apenas quando preenchido pelo usuário */}
            {hasTimeSlot && (
              <span className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-xl text-xs font-bold text-slate-700 bg-white border border-slate-200/80 shadow-2xs tabular-nums">
                <Clock className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span>{cleanedTimeSlot}</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Middle Section: Turma, Day & Pedagogical Proposal Details */}
      <div className="px-4 py-3 bg-white space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <span className="text-xs font-extrabold text-slate-900 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200">
              {plan.turma}
            </span>
            <span className="inline-flex items-center space-x-1 text-xs font-bold text-slate-600 bg-slate-50 px-2 py-1 rounded-lg border border-slate-200/70">
              <Calendar className="w-3 h-3 text-slate-400" />
              <span>{dayLabel}</span>
            </span>
          </div>

          {isPlanContentFilled(plan) ? (
            <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
              Proposta Salva
            </span>
          ) : (
            <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
              Aguardando Preenchimento
            </span>
          )}
        </div>

        {/* Pedagogical Proposal / Development */}
        {isPlanContentFilled(plan) ? (
          <div className="space-y-1">
            {(plan.title || (plan as any).proposta) && (
              <h4 className="text-xs font-bold text-slate-900 line-clamp-1">
                {plan.title || (plan as any).proposta}
              </h4>
            )}
            {(plan.development || (plan as any).descricao) ? (
              <p className="text-[11px] text-slate-600 line-clamp-2 leading-relaxed">
                {plan.development || (plan as any).descricao}
              </p>
            ) : null}
            {hasResponsible && (
              <div className="text-[10px] text-slate-500 font-medium flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-0.5">
                {adiLabel && (
                  <span>
                    ADI: <span className="font-bold text-slate-700">{adiLabel}</span>
                  </span>
                )}
                {monitorsLabel && (
                  <span>
                    Monitora: <span className="font-bold text-slate-800">{monitorsLabel}</span>
                  </span>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="py-1 px-2.5 bg-slate-50 border border-dashed border-slate-200 rounded-xl text-center space-y-0.5">
            <p className="text-[11px] text-slate-500 font-medium">
              Proposta pedagógica ainda não registrada.
            </p>
            {hasResponsible && (
              <p className="text-[10px] text-slate-600 font-semibold">
                {monitorsLabel ? `Monitora: ${monitorsLabel}` : `ADI: ${adiLabel}`}
              </p>
            )}
          </div>
        )}

        {/* Box de Observação Automática • Modalidade Paralela (Exibido EXCLUSIVAMENTE em Reforço e Lego) */}
        {isReforcoActivity(plan) && (
          reforcoStudents && reforcoStudents.length > 0 ? (
            <div className="bg-amber-500/10 border-2 border-amber-500/50 rounded-xl p-2.5 space-y-1.5 shadow-2xs animate-in fade-in duration-150">
              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center space-x-1.5 text-[11px] font-black text-amber-950">
                  <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping" />
                  <span>⚡ MODALIDADE PARALELA • REFORÇO ({reforcoStudents.length})</span>
                </span>
                <span className="text-[9px] font-black uppercase text-amber-800 bg-amber-100 border border-amber-300 px-1.5 py-0.5 rounded">
                  Reforço e Lego
                </span>
              </div>
              <p className="text-[10px] text-amber-900 font-semibold leading-tight">
                Alunos convocados para a sala de Reforço Escolar neste horário:
              </p>
              <div className="flex flex-wrap gap-1 items-center pt-0.5">
                {reforcoStudents.map((st) => (
                  <span
                    key={st.id}
                    className="bg-white border border-amber-300 text-amber-950 px-2 py-0.5 rounded-md text-[10px] font-bold shadow-2xs flex items-center space-x-1"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    <span>{st.name}</span>
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <div className="bg-amber-50/90 border border-amber-200/80 rounded-xl p-2.5 shadow-2xs animate-in fade-in duration-150 text-amber-900">
              <div className="flex items-center space-x-1.5 text-[11px] font-bold">
                <span>ℹ️ Sem Aula de Reforço (Período Finalizado / Sem Alunos Ativos nesta Data)</span>
              </div>
            </div>
          )
        )}
      </div>

      {/* Bottom Section: Status Selector & Actions */}
      <div className="p-3 pt-2.5 border-t border-slate-100 bg-slate-50/40 flex items-center justify-between gap-2">
        {/* Status Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowStatusMenu(!showStatusMenu)}
            className={`inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer shadow-2xs ${statusStyle.bg}`}
            title="Alterar status de execução"
          >
            {plan.status === 'realizada' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
            {plan.status === 'pendente' && <Clock className="w-3.5 h-3.5 text-slate-500" />}
            {plan.status === 'substituida' && <RefreshCw className="w-3.5 h-3.5 text-amber-600" />}
            <span>{statusStyle.label}</span>
            <ChevronDown className="w-3 h-3 opacity-60 ml-0.5" />
          </button>

          {showStatusMenu && (
            <>
              <div
                className="fixed inset-0 z-20"
                onClick={() => setShowStatusMenu(false)}
              />
              <div className="absolute left-0 bottom-full mb-1 w-44 bg-white rounded-xl shadow-xl border border-slate-200 py-1.5 z-30 animate-in fade-in zoom-in-95">
                <div className="px-3 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Status da Atividade
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onStatusChange(plan.id, 'realizada');
                    setShowStatusMenu(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-xs font-bold flex items-center space-x-2 hover:bg-emerald-50 text-emerald-800 transition-colors cursor-pointer ${
                    plan.status === 'realizada' ? 'bg-emerald-50/70 font-black' : ''
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Realizada</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onStatusChange(plan.id, 'pendente');
                    setShowStatusMenu(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-xs font-bold flex items-center space-x-2 hover:bg-slate-50 text-slate-700 transition-colors cursor-pointer ${
                    plan.status === 'pendente' ? 'bg-slate-100 font-black' : ''
                  }`}
                >
                  <Clock className="w-4 h-4 text-slate-500" />
                  <span>Pendente</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowStatusMenu(false);
                    onEdit({ ...plan, status: 'substituida' });
                  }}
                  className={`w-full px-3 py-2 text-left text-xs font-bold flex items-center space-x-2 hover:bg-amber-50 text-amber-900 transition-colors cursor-pointer ${
                    plan.status === 'substituida' ? 'bg-amber-50/70 font-black' : ''
                  }`}
                >
                  <RefreshCw className="w-4 h-4 text-amber-600" />
                  <span>Substituída...</span>
                </button>
              </div>
            </>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex items-center space-x-1">
          <button
            type="button"
            onClick={() => onDuplicate(plan)}
            className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
            title="Duplicar Atividade"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onEdit(plan)}
            className="px-2.5 py-1.5 text-xs font-bold text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100 rounded-lg border border-indigo-200/70 transition-colors flex items-center space-x-1 cursor-pointer shadow-2xs"
            title="Editar Proposta"
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>Editar</span>
          </button>

          {isCoordinator && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onDelete(plan.id, plan);
              }}
              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
              title={`Excluir atividade "${plan.title || plan.category || 'Atividade'}" da turma ${plan.turma}`}
            >
              <Trash2 className="w-3.5 h-3.5 pointer-events-none" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

