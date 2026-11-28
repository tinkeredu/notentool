import { useState, type ReactNode } from "react";

export type ContextMenuItem = {
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
};

export function ContextMenu({ items, label = "Aktionen" }: { items: ContextMenuItem[]; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative inline-block">
      <button
        type="button"
        aria-label={label}
        className="w-10 h-10 rounded-full border border-neutral-200 bg-white text-lg leading-none text-neutral-600 shadow-sm hover:bg-neutral-50"
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
      >
        ⋯
      </button>
      {open && (
        <>
          <button type="button" aria-label="Menü schließen" className="fixed inset-0 z-20 cursor-default" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-11 z-30 min-w-48 overflow-hidden rounded-xl border bg-white shadow-lg">
            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                disabled={item.disabled}
                className={`block w-full px-4 py-3 text-left text-sm hover:bg-neutral-50 disabled:opacity-40 ${item.danger ? "text-red-600" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                  item.onClick();
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function SectionTitle({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div className="space-y-1">
      <h2 className="text-lg font-semibold">{children}</h2>
      {hint && <p className="text-sm text-neutral-500">{hint}</p>}
    </div>
  );
}
