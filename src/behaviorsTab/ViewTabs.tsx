export type View = "keymap" | "behaviors";

const TABS: [View, string][] = [
  ["keymap", "Keymap"],
  ["behaviors", "Behaviors"],
];

export const ViewTabs = ({
  view,
  onChange,
}: {
  view: View;
  onChange: (view: View) => void;
}) => (
  <nav
    aria-label="Views"
    className="flex gap-1 px-3 border-b border-[color:color-mix(in_srgb,currentColor_12%,transparent)]"
  >
    {TABS.map(([id, label]) => (
      <button
        key={id}
        type="button"
        aria-current={view === id ? "page" : undefined}
        onClick={() => onChange(id)}
        className={`px-3 py-1 border-b-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${
          view === id
            ? "border-primary font-semibold"
            : "border-transparent hover:bg-base-300"
        }`}
      >
        {label}
      </button>
    ))}
  </nav>
);
