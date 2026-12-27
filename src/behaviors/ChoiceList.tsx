import {
  KeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Search, X } from "lucide-react";

import { searchOptions, type Option } from "./options";

export interface ChoiceListProps {
  label: string;
  options: Option[];
  value: number;
  onChoose: (value: number) => void;
}

/** A searchable list box, driven from its search field. */
export const ChoiceList = ({
  label,
  options,
  value,
  onChoose,
}: ChoiceListProps) => {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      options.findIndex((o) => o.value === value),
    ),
  );
  const found = useMemo(() => searchOptions(options, query), [options, query]);

  const show = (index: number, centered = false) => {
    const box = list.current;
    const item = box?.children[index] as HTMLElement | undefined;
    if (!box || !item) return;

    const top = item.offsetTop;
    const bottom = top + item.offsetHeight;
    if (centered) {
      box.scrollTop = top - (box.clientHeight - item.offsetHeight) / 2;
    } else if (top < box.scrollTop) {
      box.scrollTop = top;
    } else if (bottom > box.scrollTop + box.clientHeight) {
      box.scrollTop = bottom - box.clientHeight;
    }
  };

  useEffect(() => input.current?.focus(), []);

  // A new search starts at its best match, and clearing it at the value.
  useEffect(() => {
    show(active, true);
    // Arrow keys scroll by themselves, only as far as needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const search = (text: string) => {
    setQuery(text);
    setActive(
      text
        ? 0
        : Math.max(
            0,
            options.findIndex((o) => o.value === value),
          ),
    );
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      const next = Math.min(found.length - 1, Math.max(0, active + step));
      setActive(next);
      show(next);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (found[active]) onChoose(found[active].value);
    }
  };

  return (
    <div className="flex flex-col gap-2 min-h-0">
      <div className="flex items-center gap-2 px-2 rounded bg-base-300 focus-within:ring-2 ring-primary">
        <Search aria-hidden className="size-4 opacity-60" />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label={`Search ${label}`}
          aria-expanded
          aria-controls={id}
          aria-activedescendant={found[active] && `${id}-${active}`}
          autoComplete="off"
          className="flex-1 min-w-0 py-2 bg-transparent outline-none"
          placeholder="Search"
          value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              search("");
              input.current?.focus();
            }}
          >
            <X aria-hidden className="size-4" />
          </button>
        )}
      </div>
      <ul
        ref={list}
        id={id}
        role="listbox"
        aria-label={label}
        className="relative h-72 max-h-[45vh] overflow-y-auto rounded bg-base-200"
      >
        {found.map((option, i) => (
          <li
            key={option.value}
            id={`${id}-${i}`}
            role="option"
            aria-selected={option.value === value}
            className={`flex items-center gap-2 px-2 py-1 cursor-pointer select-none hover:bg-base-300 ${
              i === active ? "bg-base-300 ring-2 ring-inset ring-primary" : ""
            }`}
            // Keeps the focus, and so the arrow keys, in the search field.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setActive(i);
              onChoose(option.value);
            }}
          >
            <span className="flex-1 min-w-0">
              <span className="block">{option.short}</span>
              {option.long && option.long !== option.short && (
                <span className="block text-[0.75rem] italic opacity-60">
                  {option.long}
                </span>
              )}
            </span>
            {option.value === value && <span aria-hidden>✔</span>}
          </li>
        ))}
      </ul>
      {found.length === 0 && <p className="opacity-60">No matches</p>}
    </div>
  );
};
