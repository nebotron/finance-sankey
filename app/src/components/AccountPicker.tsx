import { useEffect, useId, useRef, useState } from 'react';
import { Input } from './Findable';

interface Props {
  /** The account name currently in effect. */
  value: string;
  /** Existing account names to offer. */
  names: string[];
  /** Called with a trimmed, non-empty name that differs from `value`: an existing account or a new one. */
  onCommit: (name: string) => void;
  'aria-label'?: string;
  className?: string;
}

/**
 * A text field for naming an account: type any name, or pick an existing account from the list.
 * Saves on Enter, on picking, or when focus leaves; Escape or an empty name keeps the old one.
 */
export function AccountPicker({ value, names, onCommit, className, ...aria }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  /** Set just before a blur that shouldn't save the draft again. */
  const skipBlur = useRef(false);
  const listId = useId();

  const needle = (draft ?? '').trim().toLowerCase();
  // Until something is typed, offer every account rather than only the current one.
  const options = draft === null || draft === value ? names : names.filter((n) => n.toLowerCase().includes(needle));
  const open = pos !== null && options.length > 0;

  // The list is positioned against the viewport so scrolling tables don't clip it.
  const openList = () => {
    const r = input.current!.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    const place = below < 240 && r.top > below ? { bottom: window.innerHeight - r.top + 2 } : { top: r.bottom + 2 };
    setPos({ left: r.left, width: r.width, ...place });
  };
  const close = () => {
    setPos(null);
    setActive(-1);
  };

  useEffect(() => {
    if (!pos) return;
    const onMove = (e: Event) => {
      if (!(e.target instanceof Element && e.target.id === listId)) {
        // The on-screen keyboard scrolls and resizes the page as it opens; follow the field instead of closing.
        if (document.activeElement === input.current && window.matchMedia('(pointer: coarse)').matches) openList();
        else close();
      }
    };
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [pos, listId]);

  const finish = (name: string | null) => {
    setDraft(null);
    close();
    const trimmed = name?.trim();
    if (trimmed && trimmed !== value) onCommit(trimmed);
  };
  const finishAndBlur = (name: string | null) => {
    finish(name);
    skipBlur.current = true;
    input.current?.blur();
    skipBlur.current = false;
  };

  return (
    <>
      <Input
        ref={input}
        className={className}
        value={draft ?? value}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        aria-label={aria['aria-label']}
        autoComplete="off"
        title="Type a new account name or pick an existing one"
        onFocus={(e) => {
          e.currentTarget.select();
          openList();
        }}
        onClick={() => !pos && openList()}
        onChange={(e) => {
          setDraft(e.target.value);
          setActive(-1);
          openList();
        }}
        onBlur={() => !skipBlur.current && finish(draft)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!open) return openList();
            const step = e.key === 'ArrowDown' ? 1 : -1;
            setActive((a) => (a < 0 && step < 0 ? options.length - 1 : (a + step + options.length) % options.length));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            finishAndBlur(open && active >= 0 ? options[active] : draft);
          } else if (e.key === 'Escape') {
            finishAndBlur(null);
          }
        }}
      />
      {open && (
        <ul id={listId} role="listbox" className="account-options" style={{ ...pos, width: undefined, minWidth: pos.width }}>
          {options.map((n, i) => (
            <li
              key={n}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : undefined}
              // Keep focus in the field so its blur handler doesn't run before the click.
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                // Inside a <label>, a click would otherwise focus the field again.
                e.preventDefault();
                finishAndBlur(n);
              }}
            >
              {n}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
