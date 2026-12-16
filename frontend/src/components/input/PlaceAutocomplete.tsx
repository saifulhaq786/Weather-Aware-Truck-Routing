import { useEffect, useId, useRef, useState } from 'react';
import { MapPin } from 'lucide-react';
import { fetchGeocodeSuggestions } from '../../api/geocode';
import type { GeocodeSuggestion, PlaceSelection } from '../../api/types';

interface PlaceAutocompleteProps {
  id: string;
  label: string;
  placeholder: string;
  value: PlaceSelection | null;
  onSelect: (place: PlaceSelection | null) => void;
  error?: string;
}

export function PlaceAutocomplete({
  id,
  label,
  placeholder,
  value,
  onSelect,
  error,
}: PlaceAutocompleteProps) {
  const [query, setQuery] = useState(value?.label ?? '');
  const [suggestions, setSuggestions] = useState<GeocodeSuggestion[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [isSearching, setIsSearching] = useState(false);
  const listboxId = useId();
  const errorId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setQuery(value?.label ?? '');
  }, [value]);

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const triggerSearch = (text: string) => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    abortRef.current?.abort();

    const trimmed = text.trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      setIsOpen(false);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    debounceRef.current = window.setTimeout(() => {
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      fetchGeocodeSuggestions(trimmed, 5, ctrl.signal)
        .then((items) => {
          setSuggestions(items);
          setIsOpen(items.length > 0);
          setActiveIndex(items.length > 0 ? 0 : -1);
          setIsSearching(false);
        })
        .catch((err) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setSuggestions([]);
          setIsOpen(false);
          setIsSearching(false);
        });
    }, 250);
  };

  const commitSelection = (item: GeocodeSuggestion) => {
    onSelect({
      label: item.label,
      lat: item.lat,
      lng: item.lng,
      timezone_iana: item.timezone_iana,
    });
    setQuery(item.label);
    setSuggestions([]);
    setIsOpen(false);
    setActiveIndex(-1);
  };

  return (
    <div ref={containerRef} className="relative flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-semibold tracking-wide uppercase opacity-80">
        {label}
      </label>
      <div className="relative flex items-center">
        <MapPin
          aria-hidden="true"
          className="pointer-events-none absolute left-3 h-4 w-4 text-sky-400"
        />
        <input
          id={id}
          name={id}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={
            isOpen && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined
          }
          aria-invalid={error ? 'true' : 'false'}
          aria-describedby={error ? errorId : undefined}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={placeholder}
          value={query}
          onChange={(e) => {
            const next = e.target.value;
            setQuery(next);
            if (value && next !== value.label) {
              onSelect(null);
            }
            triggerSearch(next);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (!isOpen && suggestions.length > 0) setIsOpen(true);
              setActiveIndex((prev) => (suggestions.length ? (prev + 1) % suggestions.length : -1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActiveIndex((prev) =>
                suggestions.length ? (prev - 1 + suggestions.length) % suggestions.length : -1
              );
            } else if (
              e.key === 'Enter' &&
              isOpen &&
              activeIndex >= 0 &&
              suggestions[activeIndex]
            ) {
              e.preventDefault();
              commitSelection(suggestions[activeIndex]);
            } else if (e.key === 'Escape') {
              setIsOpen(false);
            }
          }}
          className="min-h-12 w-full rounded-xl border border-[#7eaac7] bg-white/95 pr-8 pl-9 text-base text-[#0f2537] placeholder:text-[#5c788e] focus-visible:outline-2 focus-visible:outline-[#0284c7] dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
        />
        {isSearching && (
          <span
            aria-hidden="true"
            className="absolute right-3 h-3.5 w-3.5 animate-spin rounded-full border-2 border-sky-400 border-t-transparent"
          />
        )}
      </div>

      {isOpen && suggestions.length > 0 && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={`${label} suggestions`}
          className="absolute top-full z-40 mt-1 max-h-56 w-full overflow-auto rounded-lg border border-slate-300 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900"
        >
          {suggestions.map((item, idx) => {
            const active = idx === activeIndex;
            return (
              <li
                key={`${item.label}-${item.lat}-${item.lng}`}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  commitSelection(item);
                }}
                onMouseEnter={() => setActiveIndex(idx)}
                className={`flex cursor-pointer items-center justify-between px-3 py-2.5 text-sm ${
                  active
                    ? 'bg-cyan-500/15 text-[#0369a1] dark:text-cyan-300'
                    : 'text-slate-800 dark:text-slate-200'
                }`}
              >
                <span className="truncate font-medium">{item.label}</span>
                {item.timezone_iana && (
                  <span className="ml-2 shrink-0 text-[11px] opacity-65">
                    {item.timezone_iana.split('/')[1]?.replace('_', ' ')}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {error && (
        <p id={errorId} className="text-xs font-medium text-red-500">
          {error}
        </p>
      )}
    </div>
  );
}
