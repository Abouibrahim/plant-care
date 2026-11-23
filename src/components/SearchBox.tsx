// The search box of the Plants list and of the species library (Phase 19). The search follows each keystroke;
// the keyboard's search key (Enter) takes the focus from the box, which closes the phone's keyboard and leaves
// what was found in view.
import { Search } from "lucide-react";
import { t } from "../i18n";

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}

export function SearchBox({ value, onChange, placeholder }: Props) {
  return (
    <div className="input-icon search-box">
      <Search size={20} aria-hidden />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        placeholder={placeholder}
        aria-label={t.common.search}
        autoComplete="off"
        enterKeyHint="search"
      />
    </div>
  );
}
