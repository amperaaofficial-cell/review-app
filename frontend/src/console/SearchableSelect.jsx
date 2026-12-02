import { Children, createElement, isValidElement, useId, useState } from "react";
import { ChevronDown, Check } from "lucide-react";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";

function optionText(children) {
  return Children.toArray(children).map((child) => isValidElement(child) ? optionText(child.props.children) : String(child)).join("");
}

function optionsFrom(children) {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement(child)) return [];
    if (child.type === "option") return [{ value: String(child.props.value ?? optionText(child.props.children)),
      label: optionText(child.props.children), disabled: child.props.disabled }];
    return optionsFrom(child.props.children);
  });
}

// Keep a native form control for form submission and existing integrations.
// The visible control adds live filtering and keyboard navigation.
export default function SearchableSelect({ children, value, onChange, className = "inp", disabled,
  onSearchChange, loading = false, footer, ...props }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);
  const id = useId();
  const options = optionsFrom(children);
  const selected = options.find((option) => option.value === String(value ?? ""));
  const label = props["aria-label"] || props["data-testid"]?.replace(/^filter-/, "") || "options";
  const matches = options.filter((option) => !option.disabled &&
    (!option.value || option.value === "all" || option.label.toLocaleLowerCase().includes(search.toLocaleLowerCase())));
  const updateSearch = (text) => { setSearch(text); setActive(0); onSearchChange?.(text); };
  const toggle = (next) => { setOpen(next); updateSearch(""); };
  const choose = (option) => { onChange?.({ target: { value: option.value }, currentTarget: { value: option.value } }); toggle(false); };
  return <>
    <select {...props} hidden aria-hidden="true" tabIndex={-1} value={value} disabled={disabled} onChange={onChange}>{options.map((option) => createElement("option", { key: option.value, value: option.value, disabled: option.disabled }, option.label))}</select>
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <button type="button" disabled={disabled} aria-label={props["aria-label"] || undefined}
          className={`${className} flex items-center justify-between gap-2 text-left min-w-0`}>
          <span className="truncate">{selected?.label || "Select an option"}</span><ChevronDown size={15} className="shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="p-2 w-[var(--radix-popover-trigger-width)] min-w-[220px] max-w-[calc(100vw-24px)]">
        <input autoFocus className="inp mb-2" aria-label={`Search ${label}`} placeholder="Search options…"
          role="combobox" aria-expanded="true" aria-controls={id} aria-autocomplete="list"
          aria-activedescendant={matches[active] ? `${id}-${active}` : undefined}
          value={search} onChange={(event) => updateSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const next = (active + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % (matches.length || 1);
              setActive(next); document.getElementById(`${id}-${next}`)?.scrollIntoView?.({ block: "nearest" });
            }
            if (event.key === "Enter") { event.preventDefault(); if (matches[active]) choose(matches[active]); }
          }} />
        <div id={id} role="listbox" aria-label={label} className="max-h-60 overflow-y-auto">
          {matches.map((option, index) => <button type="button" role="option" id={`${id}-${index}`} key={option.value}
            aria-selected={option.value === String(value ?? "")} onMouseMove={() => setActive(index)}
            onClick={() => choose(option)}
            className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-sm rounded ${active === index ? "bg-blue-50 text-blue-700" : "hover:bg-slate-50"}`}>
            <span>{option.label}</span>{option.value === String(value ?? "") && <Check size={14} />}
          </button>)}
          {(!matches.length || (search && matches.every((option) => !option.value || option.value === "all"))) && <p role="status" className="p-3 text-sm text-slate-500">{loading ? "Searching…" : "No matching options"}</p>}
        </div>
        {footer}
      </PopoverContent>
    </Popover>
  </>;
}
