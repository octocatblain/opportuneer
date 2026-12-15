"use client";

/**
 * Form dropdowns that replace the browser's own select and datalist.
 *  - Select: a drop-in for select: write it with the same <option> children. It submits its value through a hidden field,
 *    so it works in plain server-action forms, supports `required`, and `onChange` for pick-to-save controls.
 *  - Combobox: a text field with a filtered list of suggestions; typing a value that isn't listed is allowed.
 * Both are keyboard friendly (arrows, Enter, Escape, type to jump) and the list floats above cards that clip their content.
 */
import { Children, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { input as inputClass } from "@/components/ui";

type Opt = { value: string; label: string; disabled: boolean };

const textOf = (n: ReactNode): string => (n == null || typeof n === "boolean" ? "" : Array.isArray(n) ? n.map(textOf).join("") : isValidElement(n) ? textOf((n.props as { children?: ReactNode }).children) : String(n));

function readOptions(children: ReactNode): Opt[] {
  const out: Opt[] = [];
  const walk = (nodes: ReactNode) =>
    Children.forEach(nodes, (c) => {
      if (!isValidElement(c)) return;
      const el = c as ReactElement<{ value?: string | number; disabled?: boolean; children?: ReactNode }>;
      if (el.type === "option") {
        const label = textOf(el.props.children);
        out.push({ value: el.props.value != null ? String(el.props.value) : label, label, disabled: Boolean(el.props.disabled) });
      } else if (el.props.children) walk(el.props.children); // fragments, <optgroup>
    });
  walk(children);
  return out;
}

type Pos = { left: number; width: number; top?: number; bottom?: number; maxHeight: number };

/** Where to put a floating list for a trigger: below it, or above when there is little room below. Fixed, so cards can't clip it. */
function useFloating(open: boolean, anchor: React.RefObject<HTMLElement | null>, close: () => void) {
  const [pos, setPos] = useState<Pos | null>(null);
  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const r = anchor.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 8;
    const above = r.top - 8;
    const up = below < 180 && above > below;
    setPos({ left: r.left, width: r.width, maxHeight: Math.min(288, Math.max(120, up ? above : below)), ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) });
  }, [open, anchor]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (e.target instanceof Node && (anchor.current?.contains(e.target) || (e.target as HTMLElement).closest?.("[data-float-list]"))) return;
      close();
    };
    document.addEventListener("pointerdown", away);
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", close);
    };
  }, [open, anchor, close]);
  return pos;
}

const listClass = "fixed z-[100] overflow-y-auto rounded-md border border-rule bg-white py-1 text-sm shadow-lg";
const Chevron = () => (
  <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 9l6 6 6-6" />
  </svg>
);
const Check = () => (
  <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-signal-dark" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 12l5 5 9-10" />
  </svg>
);

export function Select({
  name,
  defaultValue = "",
  required,
  disabled,
  className = inputClass,
  id,
  onChange,
  children,
  "aria-label": ariaLabel,
}: {
  name?: string;
  defaultValue?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  id?: string;
  onChange?: (value: string) => void;
  children: ReactNode;
  "aria-label"?: string;
}) {
  const options = useMemo(() => readOptions(children), [children]);
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const listId = useId();
  const close = () => setOpen(false);
  const pos = useFloating(open, trigger, close);

  const current = options.find((o) => o.value === value);
  const placeholder = !current || (current.value === "" && current.disabled);
  const openList = () => {
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const choose = (o: Opt) => {
    if (o.disabled) return;
    setValue(o.value);
    setOpen(false);
    trigger.current?.focus();
    if (o.value !== value) onChange?.(o.value);
  };
  const step = (from: number, dir: 1 | -1) => {
    for (let i = from + dir; i >= 0 && i < options.length; i += dir) if (!options[i].disabled) return i;
    return from;
  };
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, pos]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Tab") return setOpen(false);
    if (e.key === "Escape") {
      if (open) e.preventDefault();
      return setOpen(false);
    }
    if (["ArrowDown", "ArrowUp", "Enter", " ", "Home", "End"].includes(e.key)) e.preventDefault();
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) openList();
      return;
    }
    if (e.key === "ArrowDown") setActive((a) => step(a, 1));
    else if (e.key === "ArrowUp") setActive((a) => step(a, -1));
    else if (e.key === "Home") setActive(step(-1, 1));
    else if (e.key === "End") setActive(step(options.length, -1));
    else if (e.key === "Enter" || e.key === " ") options[active] && choose(options[active]);
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      // Type to jump to the next option starting with those letters.
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + e.key.toLowerCase(), at: now };
      const i = options.findIndex((o, n) => n >= 0 && !o.disabled && o.label.toLowerCase().startsWith(typed.current.text));
      if (i >= 0) setActive(i);
    }
  };

  return (
    <div className="relative">
      {/* The form value. Kept as a real (invisible) field so `required` and form reset work like a native select. */}
      <input tabIndex={-1} aria-hidden name={name} value={value} required={required} disabled={disabled} onChange={() => {}} onFocus={() => trigger.current?.focus()} className="pointer-events-none absolute inset-x-0 bottom-0 h-px w-full opacity-0" />
      <button
        ref={trigger}
        type="button"
        id={id}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onKey}
        className={`${className} flex items-center justify-between gap-2 text-left ${open ? "!border-ink-3" : ""} ${placeholder ? "text-mist" : ""}`}
      >
        <span className="min-w-0 flex-1 truncate">{current?.label || "Select…"}</span>
        <Chevron />
      </button>
      {open && pos && (
        <ul ref={list} id={listId} role="listbox" data-float-list className={listClass} style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight }}>
          {options.map((o, i) => (
            <li
              key={`${o.value}-${i}`}
              data-i={i}
              role="option"
              aria-selected={o.value === value}
              aria-disabled={o.disabled || undefined}
              onPointerEnter={() => !o.disabled && setActive(i)}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => choose(o)}
              className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 ${i === active ? "bg-paper-2" : ""} ${o.disabled ? "cursor-default text-mist" : "text-ink"} ${o.value === value ? "font-semibold" : ""}`}
            >
              <span className="min-w-0 truncate">{o.label || "—"}</span>
              {o.value === value && <Check />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A text field with a list of suggestions to pick from (what <input list> does, but styled). Any typed value is allowed. */
export function Combobox({ name, defaultValue = "", options, placeholder, className = inputClass, id, "aria-label": ariaLabel }: { name?: string; defaultValue?: string; options: string[]; placeholder?: string; className?: string; id?: string; "aria-label"?: string }) {
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const close = () => setOpen(false);
  const pos = useFloating(open, box, close);
  // Show everything until the person types something that isn't already the chosen value.
  const q = value.trim().toLowerCase();
  const shown = useMemo(() => (q && !options.some((o) => o.toLowerCase() === q) ? options.filter((o) => o.toLowerCase().includes(q)) : options), [options, q]);
  useEffect(() => {
    if (open && active >= 0) list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);
  const pick = (v: string) => {
    setValue(v);
    setOpen(false);
  };

  return (
    <div ref={box} className="relative">
      <input
        id={id}
        name={name}
        value={value}
        autoComplete="off"
        placeholder={placeholder}
        aria-label={ariaLabel}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        onChange={(e) => {
          setValue(e.target.value);
          setActive(-1);
          setOpen(true);
        }}
        onFocus={() => options.length && setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") return setOpen(false);
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) return setOpen(true);
            setActive((a) => Math.min(shown.length - 1, Math.max(0, a + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "Enter" && open && active >= 0 && shown[active]) {
            e.preventDefault(); // pick the suggestion instead of submitting the form
            pick(shown[active]);
          }
        }}
        className={`${className} ${options.length ? "pr-9" : ""}`}
      />
      {options.length > 0 && (
        <button type="button" tabIndex={-1} aria-label="Show suggestions" onClick={() => setOpen((o) => !o)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted hover:text-ink">
          <Chevron />
        </button>
      )}
      {open && pos && shown.length > 0 && (
        <ul ref={list} id={listId} role="listbox" data-float-list className={listClass} style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight }}>
          {shown.map((o, i) => (
            <li key={o} data-i={i} role="option" aria-selected={o === value} onPointerDown={(e) => e.preventDefault()} onClick={() => pick(o)} onPointerEnter={() => setActive(i)} className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-ink ${i === active ? "bg-paper-2" : ""} ${o === value ? "font-semibold" : ""}`}>
              <span className="min-w-0 truncate">{o}</span>
              {o === value && <Check />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
