import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { parseTime } from '../../lib/time-entry.js';
import { endMinutes, formatDuration, MIDNIGHT, toMinutes } from '../../lib/time-log.js';

export const STEP_MINUTES = 15;
const DEFAULT_ANCHOR = 9 * 60;
const LIST_ROOM_PX = 250;
const pad = (value) => String(value).padStart(2, '0');
const DAY_MINUTES = 24 * 60;
const toTime = (minutes) => `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`; // 1440 reads 00:00
const SLOTS = Array.from({ length: DAY_MINUTES / STEP_MINUTES }, (_, index) => index * STEP_MINUTES);
// An end field swaps the first slot (the start of the day) for the last one: midnight, the end of the day.
const END_SLOTS = [...SLOTS.slice(1), DAY_MINUTES];

// In an end field "24:00" is another way to type midnight.
const parseTyped = (text, endOfDay) => (endOfDay && /^24(?::?00)?$/.test(String(text).trim()) ? MIDNIGHT : parseTime(text));

function rangeMessage(parsed, min, max, minutesOf) {
  if (parsed === null) return 'Not a time. Try 9, 930, 5p or 17:15.';
  if (!parsed) return '';
  const minutes = minutesOf(parsed);
  if (min !== null && minutes < min) return `Must be ${toTime(min)} or later.`;
  if (max !== null && minutes > max) return `Must be ${toTime(max)} or earlier.`;
  return '';
}

// A 24h time field: type a time ("9", "930", "5p", "17:15") or pick a 15-minute slot from the list.
// `min`/`max` (minutes, inclusive) limit the slots and typed values; `from` (minutes) makes each slot show
// its duration from that point, which is how the end field shows the span length. Commits a normalized
// HH:MM on blur or Enter; invalid or out-of-range text snaps back to the current value. `endOfDay` marks an
// end field, where 00:00 means midnight at the end of the day: it is the last slot, not the first.
function TimeInput({ value, label, onCommit, min = null, max = null, from = null, endOfDay = false }) {
  const listId = useId();
  const inputRef = useRef(null);
  const wrapRef = useRef(null);
  const listRef = useRef(null);
  const skipBlurCommit = useRef(false);
  const [draft, setDraft] = useState(null);
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(false);
  const [active, setActive] = useState(null);

  const slots = useMemo(
    () => (endOfDay ? END_SLOTS : SLOTS).filter((slot) => (min === null || slot >= min) && (max === null || slot <= max)),
    [min, max, endOfDay],
  );
  const minutesOf = endOfDay ? endMinutes : toMinutes;
  const parsedDraft = draft === null ? undefined : parseTyped(draft, endOfDay);
  const message = draft === null ? '' : rangeMessage(parsedDraft, min, max, minutesOf);
  const valueMinutes = value ? minutesOf(value) : null;
  const typedMinutes = parsedDraft ? minutesOf(parsedDraft) : null;
  const target = active ?? typedMinutes ?? valueMinutes ?? Math.max(DEFAULT_ANCHOR, min ?? 0);
  const targetSlot = slots.find((slot) => slot >= target) ?? slots[slots.length - 1];

  useLayoutEffect(() => {
    if (!open || !wrapRef.current) return;
    const rect = wrapRef.current.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom;
    setOpenUp(below < LIST_ROOM_PX && rect.top > below);
  }, [open]);

  useEffect(() => {
    const list = listRef.current;
    const option = list?.querySelector(`[data-slot="${targetSlot}"]`);
    if (option) list.scrollTop = option.offsetTop - list.clientHeight / 2 + option.offsetHeight / 2;
  }, [open, targetSlot]);

  const close = () => { setOpen(false); setActive(null); };
  const commitValue = (next) => {
    setDraft(null);
    close();
    if (next !== value) onCommit(next);
  };
  const commitDraft = () => {
    if (draft === null) return;
    const parsed = parseTyped(draft, endOfDay);
    if (parsed !== null && !rangeMessage(parsed, min, max, minutesOf)) commitValue(parsed);
    else { setDraft(null); close(); }
  };
  const move = (step) => {
    setOpen(true);
    if (!slots.length) return;
    const index = slots.indexOf(targetSlot);
    const base = active === null && typedMinutes === null && valueMinutes === null ? -step : index;
    setActive(slots[Math.min(slots.length - 1, Math.max(0, base + step))]);
  };
  const finish = (action) => { skipBlurCommit.current = true; action(); inputRef.current?.blur(); };

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); move(1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); move(-1); }
    else if (event.key === 'Enter') {
      event.preventDefault();
      finish(() => (open && active !== null ? commitValue(toTime(active)) : commitDraft()));
    } else if (event.key === 'Escape') { finish(() => { setDraft(null); close(); }); }
  };
  const onBlur = () => {
    if (skipBlurCommit.current) { skipBlurCommit.current = false; return; }
    commitDraft();
    close();
  };

  return <div className="time-field" ref={wrapRef}>
    <input ref={inputRef} className={`time-input ${message ? 'invalid' : ''}`} type="text" inputMode="text" autoComplete="off" placeholder="--:--"
      role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-invalid={message ? true : undefined}
      aria-activedescendant={open && active !== null ? `${listId}-${active}` : undefined}
      value={draft ?? value} title={label} aria-label={label}
      onFocus={(event) => { event.target.select(); setOpen(true); }} onClick={() => setOpen(true)}
      onChange={(event) => { setDraft(event.target.value); setActive(null); setOpen(true); }} onBlur={onBlur} onKeyDown={onKeyDown} />
    {open && <div className={`time-popup ${openUp ? 'up' : ''}`}>
      {message && <div className="time-hint" role="alert">{message}</div>}
      <ul className="time-list" id={listId} role="listbox" aria-label={`${label} Options`} ref={listRef}>
        {slots.map((slot) => <li key={slot} id={`${listId}-${slot}`} data-slot={slot} role="option" aria-selected={slot === valueMinutes}
          className={`time-option ${slot === valueMinutes ? 'selected' : ''} ${slot === active ? 'active' : ''}`}
          onMouseDown={(event) => event.preventDefault()} onClick={() => commitValue(toTime(slot))}>
          <span>{toTime(slot)}</span>
          {from !== null && slot > from && <span className="time-option-duration">{formatDuration(slot - from)}</span>}
        </li>)}
        {!slots.length && <li className="time-empty">No times available</li>}
      </ul>
    </div>}
  </div>;
}

export default memo(TimeInput);
