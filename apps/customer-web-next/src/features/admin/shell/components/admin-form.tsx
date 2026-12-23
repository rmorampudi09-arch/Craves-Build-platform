import type { ReactNode } from "react";

/* The buttons, fields and boxes that Coupons, Order problems, Partner offers and Office meals share. */
export const button = "inline-flex items-center justify-center gap-2 rounded-md border border-zinc-300 bg-white px-4 py-2 text-sm font-semibold disabled:opacity-50";
export const primary = `${button} border-zinc-900 bg-zinc-900 text-white`;
export const danger = `${button} border-red-300 text-red-700`;
export const input = "w-full rounded-md border border-zinc-300 px-3 py-2 text-sm disabled:bg-zinc-100 disabled:text-zinc-500";
export const label = "flex flex-col gap-1 text-sm font-medium";
export const hint = "text-xs font-normal text-zinc-600";
const TONE = {
  live: "bg-green-100 text-green-800", draft: "bg-zinc-100 text-zinc-700", paused: "bg-amber-100 text-amber-800",
  ended: "bg-zinc-200 text-zinc-600", waiting: "bg-sky-100 text-sky-800",
} as const;

export function StatusBadge({ status }: { status: { label: string; tone: keyof typeof TONE } }) {
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[status.tone]}`}>{status.label}</span>;
}
/** disabled turns off every field and button inside, for people who may only look. */
export function Section({ title, children, disabled }: { title: string; children: ReactNode; disabled?: boolean }) {
  return <fieldset disabled={disabled} className="space-y-4 rounded-xl border border-zinc-200 p-5"><legend className="px-1 text-base font-bold">{title}</legend>{children}</fieldset>;
}
export function Choice({ checked, onChange, disabled, children, type = "radio", name }: {
  checked: boolean; onChange: () => void; disabled?: boolean; children: ReactNode; type?: "radio" | "checkbox"; name?: string;
}) {
  return <label className="flex items-center gap-2 text-sm"><input type={type} name={name} checked={checked} disabled={disabled} onChange={onChange} />{children}</label>;
}
export const toggle = (values: string[], value: string) => values.includes(value) ? values.filter(item => item !== value) : [...values, value];
