import { getLocale, t, useLocale } from "../../../../../packages/i18n/react.jsx";
// Portal view or navigation module for client sections; the application shell owns session state.
import React, { useEffect, useState } from "react";
import { DocumentInfo } from "../../../../../packages/student-documents/DocumentInfo.jsx";
import "../../../../../packages/student-documents/documents.css";
import { DocumentUploadDialog } from "../../../../../packages/student-documents/DocumentDialogs.jsx";
import { BookOpen, CalendarDays, CheckCircle2, ChevronDown, CreditCard, Download, Eye, FileText, Loader2, Plus, Shield, Trash2, UploadCloud } from "lucide-react";
import { Badge, Btn, Card, CardContent, CardHeader } from "../ui.jsx";
import { SOFT, GOLD, NAVY } from "../theme.js";
import { eur, PaymentStatusBadge, paymentTitle } from "./payments/payment-utils.jsx";
import { groupStudentDocumentsByCareer, studentDocumentProgress, formatDocumentDeadline, statusLabel } from "./documents/document-utils.js";
import { Factura } from "./payments/InvoiceReceipt.jsx";
import { CareerRequirementsTimeline } from "./careers/CareerRequirementsTimeline.jsx";
import { portalApiUrl } from "../api/core.js";
import {
  paymentsList, paymentsCheckout, careersListMine,
  documentsList, documentsGet, documentsUpload, documentsRemoveFile,
} from "../api.js";

export function PagosCliente() {
  useLocale();
  const [data, setData] = useState({ user: null, payments: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [facturaOpen, setFacturaOpen] = useState(false);
  const [facturaPayment, setFacturaPayment] = useState(null);
  const [payBusy, setPayBusy] = useState(false);

  async function refresh() {
    setLoading(true); setLoadError("");
    try {
      const res = await paymentsList();
      setData(res);
    } catch (e) {
      setLoadError(e.message || "No se pudo cargar tus pagos.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { refresh(); }, []);

  function openFactura(p) { setFacturaPayment(p); setFacturaOpen(true); }
  function openInvoice(p) {
    // Si el pago tiene factura de Holded, se abre su PDF; si no (pagos antiguos),
    // se usa la factura imprimible del portal como respaldo.
    if (p && p.payment_data && p.payment_data.holded_invoice_id) {
      window.open(portalApiUrl("/api/invoice-pdf?payment_id=" + encodeURIComponent(p.id)), "_blank", "noopener");
    } else {
      openFactura(p);
    }
  }
  // Inicia el pago real y redirige a la pasarela segura configurada.
  async function startCheckout(p) {
    setPayBusy(true); setLoadError("");
    try {
      const r = await paymentsCheckout(p.installment);
      if (r && r.url) { window.location.href = r.url; return; }
      setLoadError("No se pudo iniciar el pago."); setPayBusy(false);
    } catch (e) {
      if (["revolut_not_configured", "payment_provider_not_configured"].includes(e.data?.error)) setLoadError("La pasarela de pago no está configurada todavía. Contacta con tu asesor.");
      else setLoadError(e.message || "No se pudo iniciar el pago.");
      setPayBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title={t("Mis pagos")} subtitle={t("Las cuotas de tu programa")} icon={CreditCard} />
        <CardContent>
          {loading ? (
            <div className="text-sm text-slate-400 text-center py-10 flex items-center justify-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />{t(" Cargando tus pagos…")}</div>
          ) : loadError ? (
            <div className="text-sm text-rose-600 bg-rose-50 rounded-xl px-3 py-2">{t(loadError)}</div>
          ) : (
            <div className="space-y-3">
              {data.payments.map((p) => {
                const isPaid     = p.status === "paid";
                const isUnlocked = p.status === "unlocked";
                const isLocked   = p.status === "locked";
                return (
                  <div key={p.id} className="student-payment-row rounded-xl border border-slate-100 bg-white px-4 py-3 flex items-center gap-4">
                    <div className="h-10 w-10 rounded-xl grid place-items-center flex-shrink-0"
                      style={isPaid ? { background: "#10b981", color: "#FEFBE5" } : isUnlocked ? { background: GOLD, color: NAVY } : { background: "#EDECDB", color: "#687088" }}>
                      {isPaid ? <CheckCircle2 className="h-5 w-5" /> : isLocked ? <Shield className="h-5 w-5" /> : <CreditCard className="h-5 w-5" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-slate-900">{t(paymentTitle(p, data.payments.filter((x) => x.installment <= 3).length))} · {eur(p.amount)}</div>
                      <div className="text-xs text-slate-400">
                        {isPaid && p.payment_data?.source === 'mentoria_credit' ? t('Cubierta por el pago de Mentoría') : isPaid && p.paid_at && t("Pagado el {0}", [new Date(p.paid_at).toLocaleDateString(getLocale())])}
                        {isUnlocked && p.unlocked_at && t("Disponible desde el {0}", [new Date(p.unlocked_at).toLocaleDateString(getLocale())])}
                        {isLocked && t("Se desbloqueará cuando tu asesor lo indique", [])}
                      </div>
                      {p.due_date && !isPaid && (
                        <div className="text-xs text-amber-600 mt-0.5">{t("Fecha límite: ")}{new Date(p.due_date + "T00:00:00").toLocaleDateString(getLocale())}</div>
                      )}
                    </div>
                    <PaymentStatusBadge status={p.status} />
                    <div className="flex gap-1 flex-shrink-0">
                      {isPaid && p.amount > 0 && (
                        <Btn variant="secondary" size="sm" onClick={() => openInvoice(p)}><FileText className="h-3.5 w-3.5" /> {p.payment_data?.holded_invoice_id ? t("Factura") : t("Justificante")}</Btn>
                      )}
                      {isUnlocked && (
                        <Btn size="sm" variant="gold" disabled={payBusy} onClick={() => startCheckout(p)}>
                          {payBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : t("Pagar")}
                        </Btn>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Factura open={facturaOpen} onClose={() => setFacturaOpen(false)} user={data.user} payment={facturaPayment} />
    </div>
  );
}

// =====================
//  PAGOS — ADMIN (por cliente)
// =====================

export function CarrerasCliente() {
  useLocale();
  const [careers, setCareers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function refresh() {
    setLoading(true); setError("");
    try {
      const res = await careersListMine();
      setCareers(res.careers || []);
    } catch (e) { setError(e.message || "No se pudo cargar."); }
    finally { setLoading(false); }
  }
  useEffect(() => { refresh(); }, []);

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title={t("Mis carreras")} subtitle={t("Tu asesor te ha asignado las siguientes")} icon={BookOpen} />
        <CardContent>
          {loading ? (
            <div className="text-sm text-slate-400 text-center py-8 flex items-center justify-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />{t(" Cargando…")}</div>
          ) : error ? (
            <div className="text-sm text-rose-600 bg-rose-50 rounded-xl px-3 py-2">{t(error)}</div>
          ) : careers.length === 0 ? (
            <div className="text-sm text-slate-400 text-center py-8">{t("Aún no tienes carreras asignadas. Tu asesor te las asignará tras la fase de presentación.")}</div>
          ) : (
            <div className="space-y-2">
              {careers.map((c) => (
                <div key={c.id} className="flex items-center gap-3 rounded-xl border border-slate-100 bg-white px-4 py-3">
                  <div className="h-9 w-9 rounded-xl grid place-items-center flex-shrink-0" style={{ background: SOFT }}>
                    <BookOpen className="h-4 w-4" style={{ color: NAVY }} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-slate-900">{c.name}</div>
                    <div className="text-xs text-slate-500 mt-1">{c.university}{c.city ? ` · ${c.city}` : ""}</div>
                  </div>
                  <Badge tone="green">{t("Asignada")}</Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      <CareerRequirementsTimeline careers={careers} />
    </div>
  );
}

// =====================
//  CARRERAS — ADMIN
// =====================

export function DocumentosCliente() {
  useLocale();
  const [docs, setDocs] = useState([]);
  const [events, setEvents] = useState([]);
  const [expandedGroups, setExpandedGroups] = useState({});
  const [careers, setCareers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [careerError, setCareerError] = useState("");
  const [fileAction, setFileAction] = useState(null);
  const [uploadRequest, setUploadRequest] = useState(null);

  async function refresh() {
    setLoading(true); setError("");
    try {
      const [documentsResult, careersResult] = await Promise.allSettled([documentsList(), careersListMine()]);
      if (documentsResult.status === "rejected") throw documentsResult.reason;
      setDocs(documentsResult.value.documents || []);
      setEvents(documentsResult.value.events || []);
      if (careersResult.status === "fulfilled") {
        setCareers(careersResult.value.careers || []);
        setCareerError("");
      } else {
        setCareerError("No se pudieron cargar las carreras. Los documentos se muestran sin agrupar.");
      }
    } catch (e) { setError(e.message || "Error."); }
    finally { setLoading(false); }
  }
  useEffect(() => { refresh(); }, []);

  async function upload(doc, file, comment, append) {
    if (!file || fileAction) return;
    setFileAction({ id: doc.id, type: 'upload' }); setError("");
    try {
      await documentsUpload(doc.id, file, comment, { append });
      await refresh();
    } catch (e) {
      if (e.status === 409) await refresh();
      setError(e.status === 409 ? "El archivo ha cambiado. Revisa la entrega actual y vuelve a intentarlo." : e.message || "Error al subir.");
      throw e;
    }
    finally { setFileAction(null); }
  }
  async function removeFile(doc) {
    if (fileAction || !window.confirm(t("¿Borrar los archivos de «{0}»? El requisito y su plantilla se conservarán y podrás subir otros archivos.", [doc.name]))) return;
    setFileAction({ id: doc.id, type: 'remove' }); setError("");
    try {
      await documentsRemoveFile(doc.id, doc.uploaded_at);
      await refresh();
    } catch (e) {
      if (e.status === 409) await refresh();
      setError(e.status === 409 ? "El archivo ha cambiado. Revisa la entrega actual y vuelve a intentarlo." : "No se pudo borrar el archivo. Vuelve a intentarlo.");
    }
    finally { setFileAction(null); }
  }
  async function downloadTemplate(doc) {
    const full = await documentsGet(doc.id);
    if (!full.document?.template_url) return;
    const a = document.createElement("a");
    a.href = full.document.template_url;
    a.download = full.document.template_filename || (doc.name + ".file");
    document.body.appendChild(a); a.click(); a.remove();
  }
  async function viewMy(doc, index = 0) {
    const full = await documentsGet(doc.id);
    const url = full.document?.files?.[index]?.url || (index === 0 ? full.document?.file_url : null);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  }

  const { groups, ungrouped } = groupStudentDocumentsByCareer(docs, careerError ? [] : careers);
  const documentGroups = [
    ...groups.map((group) => ({ ...group, key: group.career.id })),
    ...(ungrouped.length ? [{
      key: "other",
      label: careerError ? "Documentos sin clasificar" : "Otros documentos",
      career: null,
      documents: ungrouped,
    }] : []),
  ];

  function renderDoc({ document: d, careerNames, deadline, noDeadline }, groupKey) {
    const dueDate = formatDocumentDeadline(deadline);
    const info = statusLabel(d.status);
    return (
      <div key={`${groupKey}-${d.id}`} className="student-document-card rounded-xl border border-slate-100 px-3 py-2.5" data-document-state={d.status}>
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-slate-900">{t(d.name)}</div>
            {d.instructions && <p className="mt-1 whitespace-pre-line text-xs text-slate-600">{d.instructions}</p>}
            <div className="student-document-deadline"><CalendarDays size={13} aria-hidden="true" />
              {dueDate ? <span>{t("Fecha límite: ")}<time dateTime={deadline}>{dueDate}</time></span> : <span>{t(noDeadline ? "Sin deadline" : "Sin fecha asignada")}</span>}
            </div>
            <div className="text-xs text-slate-400">
              {d.required ? t("Obligatorio") : t("Opcional")}
              {d.uploaded_at && t(" · subido {0}", [new Date(d.uploaded_at).toLocaleDateString(getLocale())])}
              {d.rejection_reason && ` · ${d.rejection_reason}`}
            </div>
            {careerNames.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1 text-xs text-slate-600">
                <span className="font-semibold">{t("Carreras:")}</span>
                {careerNames.map((name) => <span key={name} className="rounded-md bg-slate-100 px-2 py-0.5">{name}</span>)}
              </div>
            )}
          </div>
          <div className="flex flex-col items-end gap-1 self-start">
            <DocumentInfo name={d.name} description={d.description} />
            <Badge tone={info.tone}>{t(info.label)}</Badge>
          </div>
        </div>
        <div className="flex flex-wrap gap-1 mt-2">
          {d.has_template && (
            <Btn variant="secondary" size="sm" className="student-document-template" onClick={() => downloadTemplate(d)}>
              <Download className="h-3.5 w-3.5" />{t("Descargar plantilla")}</Btn>
          )}
          <div className="student-document-upload-actions">
            <Btn size="sm" disabled={!!fileAction} onClick={() => setUploadRequest({ ...d, append: false })}>
              {fileAction?.id === d.id && fileAction.type === 'upload' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UploadCloud className="h-3.5 w-3.5" />}{t(d.has_file ? "Sustituir archivos" : "Subir")}</Btn>
            <Btn variant="secondary" size="sm" disabled={!!fileAction || d.files?.length >= 10} aria-label={t('Añadir archivos a {0}', [d.name])} title={t('Añadir archivos')} onClick={() => setUploadRequest({ ...d, append: true })}>
              <Plus className="h-4 w-4" aria-hidden="true" /></Btn>
          </div>
          {d.has_file && (
            <>
              <Btn variant="secondary" size="sm" disabled={!!fileAction} onClick={() => removeFile(d)}>
                {fileAction?.id === d.id && fileAction.type === 'remove' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}{t("Borrar archivos")}</Btn>
            </>
          )}
        </div>
        {d.has_file && <ul className="student-document-files">{(d.files?.length ? d.files : [{ filename: d.file_filename || d.name }]).map((file, index) => <li key={index}>
          <button type="button" onClick={() => viewMy(d, index)}><Eye size={14} aria-hidden="true" /><span>{file.filename}</span><span className="sr-only">{t('Abrir archivo')}</span></button>
        </li>)}</ul>}
        {d.has_file && d.status === 'validated' && <p className="mt-2 text-xs text-slate-500">{t("Si añades o sustituyes archivos, la entrega deberá revisarse otra vez.")}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title={t("Mis documentos")} subtitle={t("Cada documento compartido sirve para todas las carreras indicadas: súbelo una sola vez")} icon={FileText} />
        <CardContent>
          {error && <div className="text-sm text-rose-600 bg-rose-50 rounded-xl px-3 py-2 mb-3">{t(error)}</div>}
          {careerError && <div className="text-sm text-amber-700 bg-amber-50 rounded-xl px-3 py-2 mb-3">{t(careerError)}</div>}
          {loading ? (
            <div className="text-sm text-slate-400 text-center py-8 flex items-center justify-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />{t(" Cargando…")}</div>
          ) : docs.length === 0 ? (
            <div className="text-sm text-slate-400 text-center py-8">{t("Aún no tienes documentos solicitados. Aparecerán aquí cuando tu asesor te asigne una carrera.")}</div>
          ) : (
            <div className="space-y-5">
              {documentGroups.map((group) => {
                const progress = studentDocumentProgress(group.documents);
                return (
                <details key={group.key} className="student-document-group" open={Boolean(expandedGroups[group.key])}
                  onToggle={(event) => {
                    const isOpen = event.currentTarget.open;
                    setExpandedGroups((previous) => previous[group.key] === isOpen ? previous : { ...previous, [group.key]: isOpen });
                  }}>
                  <summary className="student-document-summary">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">{group.career?.name || t(group.label)}</h2>
                      {group.career?.university && <p className="mt-0.5 text-xs text-slate-500">{group.career.university}{group.career.city ? ` · ${group.career.city}` : ""}</p>}
                    </div>
                    <span className="student-document-summary-actions">
                      <span className="student-document-summary-counts">
                        <span className="student-document-progress" title={t("Documentos entregados")} aria-label={t("{0} de {1} documentos entregados", [progress.delivered, progress.total])}>{progress.delivered}/{progress.total}{t(" entregados")}</span>
                        <span className="student-document-review">{t(progress.pendingReview === 1 ? "{0} pendiente de revisión" : "{0} pendientes de revisión", [progress.pendingReview])}</span>
                      </span>
                      <span className="student-document-chevron"><ChevronDown className="h-4 w-4" aria-hidden="true" /></span>
                    </span>
                  </summary>
                  <div className="student-document-list space-y-2">{group.documents.map((entry) => renderDoc(entry, group.key))}</div>
                </details>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
      <CareerRequirementsTimeline careers={careerError ? [] : careers} events={events} eventsOnly title="Mis eventos" />
      {uploadRequest && <DocumentUploadDialog document={uploadRequest} multiple append={uploadRequest.append} confirmTemplate onUpload={(files, comment) => upload(uploadRequest, files, comment, uploadRequest.append)} onClose={() => setUploadRequest(null)} />}
    </div>
  );
}

// =====================
//  DOCUMENTOS — ADMIN
// =====================
