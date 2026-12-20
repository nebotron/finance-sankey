import { useLayoutEffect, useRef, useState } from 'react';
import type { InputHTMLAttributes, Ref, SelectHTMLAttributes } from 'react';

/*
 * Browsers' find-in-page (Ctrl+F) only searches text nodes, not the values shown inside
 * form controls. These drop-in replacements for <select> and <input> lay a real text
 * overlay exactly on top of the control showing what it displays, and hide the control's
 * own glyphs, so Ctrl+F finds (and visibly highlights) e.g. a rule's category or pattern.
 * Inputs show their own text again while focused, so editing is unchanged.
 */

type Mirror = HTMLSelectElement | HTMLInputElement;

function setRefs<T>(el: T | null, ...refs: (Ref<T> | undefined)[]) {
  for (const r of refs) {
    if (typeof r === 'function') r(el);
    else if (r) (r as { current: T | null }).current = el;
  }
}

/** Copy the control's text metrics onto the overlay so the two line up exactly. */
function syncStyle(control: Mirror, overlay: HTMLElement) {
  const cs = getComputedStyle(control);
  const px = (v: string) => parseFloat(v) || 0;
  const o = overlay.style;
  o.font = cs.font;
  o.letterSpacing = cs.letterSpacing;
  o.color = cs.color;
  o.textAlign = cs.textAlign;
  o.paddingLeft = `${px(cs.paddingLeft) + px(cs.borderLeftWidth)}px`;
  // Leave room for a select's arrow; an input only needs its own padding.
  o.paddingRight = `${px(cs.paddingRight) + px(cs.borderRightWidth) + (control instanceof HTMLSelectElement ? 18 : 0)}px`;
}

function useMirror(display: () => string, deps: unknown[]) {
  const control = useRef<Mirror | null>(null);
  const overlay = useRef<HTMLSpanElement>(null);
  const [text, setText] = useState('');
  useLayoutEffect(() => {
    if (control.current) setText(display());
  });
  useLayoutEffect(() => {
    if (control.current && overlay.current) syncStyle(control.current, overlay.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, ...deps]);
  return { control, overlay, text, refresh: () => control.current && setText(display()) };
}

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & { ref?: Ref<HTMLSelectElement> };

export function Select({ ref, className, onChange, ...props }: SelectProps) {
  const m = useMirror(() => (m.control.current as HTMLSelectElement).selectedOptions[0]?.text ?? '', [className, props.disabled]);
  return (
    <span className="findable">
      <select
        {...props}
        ref={(el) => setRefs(el, m.control as Ref<HTMLSelectElement>, ref)}
        className={className ? `${className} findable-control` : 'findable-control'}
        onChange={(e) => {
          onChange?.(e);
          m.refresh();
        }}
      />
      <span ref={m.overlay} className="findable-text" aria-hidden="true">
        {m.text}
      </span>
    </span>
  );
}

const TEXT_TYPES = new Set(['text', 'number', 'email', 'url', 'tel']);
type InputProps = InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> };

export function Input(props: InputProps) {
  // Search boxes, dates, files, checkboxes etc. stay plain inputs.
  if (!TEXT_TYPES.has(props.type ?? 'text')) return <input {...props} />;
  return <TextInput {...props} />;
}

function TextInput({ ref, className, onChange, ...props }: InputProps) {
  const m = useMirror(() => (m.control.current as HTMLInputElement).value, [className, props.disabled]);
  return (
    <span className="findable">
      <input
        {...props}
        ref={(el) => setRefs(el, m.control as Ref<HTMLInputElement>, ref)}
        className={className ? `${className} findable-control` : 'findable-control'}
        onChange={(e) => {
          onChange?.(e);
          m.refresh();
        }}
      />
      <span ref={m.overlay} className="findable-text" aria-hidden="true">
        {m.text}
      </span>
    </span>
  );
}
