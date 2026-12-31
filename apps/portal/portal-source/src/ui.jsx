import { t, useLocale } from "../../../../packages/i18n/react.jsx";
// Browser-side ui helper used by the application.
import { GOLD, NAVY, NAVY_DARK } from "./theme.js";

export const Card = ({ children, className = "" }) => (
  <div className={`ui-card rounded-2xl bg-white border border-slate-100 overflow-hidden ${className}`}>
    {children}
  </div>
);

export const CardHeader = ({ title, subtitle, icon: Icon, right }) => { useLocale(); return (<div className="ui-card-header px-6 py-4 border-b border-slate-100 flex items-center gap-4 justify-between">
    <div className="flex items-center gap-3 min-w-0">
      {Icon && (
        <div className="h-9 w-9 rounded-xl grid place-items-center text-white flex-shrink-0"
          style={{ background: NAVY }}>
          <Icon className="h-4 w-4" />
        </div>
      )}
      <div className="min-w-0">
        <div className="ui-card-title text-[15px] font-semibold text-slate-900 truncate" style={{ fontFamily: "var(--robin-font-display)" }}>{t(title)}</div>
        {subtitle && <div className="text-xs text-slate-500 mt-0.5 truncate">{t(subtitle)}</div>}
      </div>
    </div>
    {right && <div className="shrink-0">{t(right)}</div>}
  </div>); };

export const CardContent = ({ children, className = "" }) => <div className={`ui-card-content px-6 py-5 ${className}`}>{children}</div>;

export const Btn = ({ children, onClick, variant = "primary", className = "", disabled, type = "button", size = "md", ...props }) => {
  const base = "inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-all disabled:opacity-40 disabled:cursor-not-allowed";
  const sizes = { sm: "px-3 py-1.5 text-xs", md: "px-4 py-2 text-sm", lg: "px-6 py-3 text-base" };
  const variants = {
    primary: "text-white hover:opacity-90",
    secondary: "bg-white text-slate-800 border border-slate-200 hover:bg-slate-50",
    ghost: "bg-transparent text-slate-700 hover:bg-slate-100",
    danger: "bg-rose-600 text-white hover:bg-rose-500",
    gold: "text-[#2D3A64] hover:opacity-90",
  };
  const inlineStyle = variant === "primary"
    ? { background: NAVY }
    : variant === "gold" ? { background: GOLD } : undefined;

  return (
    <button {...props} type={type} disabled={disabled} onClick={onClick} style={inlineStyle} data-variant={variant}
      className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}>
      {children}
    </button>
  );
};

export const Field = ({ label, value, onChange, placeholder, type = "text" }) => { useLocale(); return (<label className="block">
    <div className="text-xs font-semibold text-slate-600 mb-1.5 ">{t(label)}</div>
    <input type={type} value={value || ""} onChange={(event) => onChange(event.target.value)} placeholder={t(placeholder)}
      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm outline-none focus:ring-2 focus:bg-white transition" />
  </label>); };

export const TextareaField = ({ label, value, onChange, placeholder, rows = 4 }) => { useLocale(); return (<label className="block">
    {label && <div className="text-xs font-semibold text-slate-600 mb-1.5 ">{t(label)}</div>}
    <textarea rows={rows} value={value || ""} onChange={(event) => onChange(event.target.value)} placeholder={t(placeholder)}
      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm outline-none focus:ring-2 focus:bg-white transition resize-none" />
  </label>); };

export const SelectField = ({ label, value, onChange, options = [], placeholder = "Selecciona…", allowEmpty = true }) => { useLocale(); return (<label className="block">
    {label && <div className="text-xs font-semibold text-slate-600 mb-1.5 ">{t(label)}</div>}
    <select value={value || ""} onChange={(event) => onChange(event.target.value)}
      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm outline-none focus:ring-2 focus:bg-white transition">
      {allowEmpty && <option value="">{t(placeholder)}</option>}
      {options.map((option) => {
        const optionValue = typeof option === "string" ? option : option.value;
        const optionLabel = typeof option === "string" ? option : option.label;
        return <option key={optionValue} value={optionValue}>{t(optionLabel)}</option>;
      })}
    </select>
  </label>); };

export const Badge = ({ children, tone = "slate" }) => {
  const tones = {
    slate: "bg-slate-100 text-slate-600",
    green: "bg-emerald-50 text-emerald-700 border border-emerald-200",
    amber: "bg-amber-50 text-amber-700 border border-amber-200",
    blue: "bg-sky-50 text-sky-700 border border-sky-200",
    navy: "text-white",
    rose: "bg-rose-50 text-rose-700 border border-rose-200",
    gold: "text-[#2D3A64]",
  };
  const inlineStyle = tone === "navy" ? { backgroundColor: NAVY } : tone === "gold" ? { backgroundColor: GOLD } : undefined;
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${tones[tone]}`} style={inlineStyle}>{children}</span>;
};

export const Divider = () => <div className="h-px bg-slate-100 my-4" />;
