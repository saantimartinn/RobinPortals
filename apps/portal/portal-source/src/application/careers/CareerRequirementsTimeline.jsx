import { getLocale, t, useLocale } from "../../../../../../packages/i18n/react.jsx";
// Portal view or navigation module for career requirements timeline; the application shell owns session state.
import React from "react";
import { CalendarDays, FileText, Flag, Trash2 } from "lucide-react";
import { Badge, Card, CardContent, CardHeader } from "../../ui.jsx";
import { GOLD, NAVY } from "../../theme.js";

export function careerTimelineItems(careers = [], events = []) {
  return [...careers.flatMap((career) => (career.required_docs || []).map((requirement, index) => ({
    ...requirement,
    id: requirement.id || `${career.id || 'career'}-${index}`,
    type: requirement.type === "event" ? "event" : "document",
    deadline: requirement.no_deadline ? null : requirement.deadline || null,
    careerId: career.id,
    careerName: career.name,
    university: career.university,
  }))), ...events.map(event => ({ ...event, type: 'event', independent: true, careerName: 'Independiente' }))].sort((a, b) => {
    if (a.deadline && b.deadline) return a.deadline.localeCompare(b.deadline);
    if (a.deadline) return -1;
    if (b.deadline) return 1;
    return String(a.name || "").localeCompare(String(b.name || ""), "es");
  });
}

function formatDeadline(value) {
  if (!value) return "Deadline pendiente";
  return new Date(`${value}T00:00:00`).toLocaleDateString(getLocale(), {
    day: "2-digit", month: "long", year: "numeric",
  });
}

export function CareerRequirementsTimeline({ careers = [], events = [], eventsOnly = false, title = "Timeline de requerimientos", onDeleteEvent, deletingId }) {
  useLocale();
  const items = careerTimelineItems(careers, events).filter(item => !eventsOnly || item.type === 'event');
  return (
    <Card>
      <CardHeader title={t(title)} subtitle={t(eventsOnly ? "Eventos de tus carreras e independientes, ordenados por fecha" : "Documentos y fechas clave de tus carreras, ordenados por deadline")} icon={CalendarDays} />
      <CardContent>
        {items.length === 0 ? (
          <div className="text-sm text-slate-400 text-center py-8">{t("Todavía no hay requerimientos asignados.")}</div>
        ) : (
          <div className="relative ml-3 border-l-2 border-slate-100 space-y-1">
            {items.map((item) => {
              const isEvent = item.type === "event";
              const Icon = isEvent ? Flag : FileText;
              return (
                <div key={`${item.careerId}-${item.id}`} className="relative pl-8 py-3">
                  <span className="absolute -left-[17px] top-4 h-8 w-8 rounded-full grid place-items-center border-4 border-white"
                    style={{ background: isEvent ? GOLD : NAVY, color: isEvent ? NAVY : "#FEFBE5" }}>
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="rounded-xl border border-slate-100 bg-white px-4 py-3 transition hover:border-slate-300 hover:">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900">{item.name}</div>
                        <div className="text-xs text-slate-500 mt-1">{item.careerName}{item.university ? ` · ${item.university}` : ""}</div>
                      </div>
                      <Badge tone={isEvent ? "amber" : "blue"}>{isEvent ? t("Evento") : t("Documento")}</Badge>
                    </div>
                    <div className={`mt-2 text-xs font-semibold ${item.deadline || item.no_deadline ? "text-slate-700" : "text-amber-600"}`}>
                      <CalendarDays className="inline h-3.5 w-3.5 mr-1.5 -mt-0.5" />{item.no_deadline ? t("Sin deadline") : formatDeadline(item.deadline)}
                    </div>
                    {item.independent && onDeleteEvent && <button type="button" onClick={() => onDeleteEvent(item)} disabled={deletingId === item.id} className="mt-2 inline-flex items-center gap-1 text-xs text-rose-600 disabled:opacity-50" aria-label={`Eliminar evento ${item.name}`}><Trash2 size={13} />Eliminar evento</button>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
