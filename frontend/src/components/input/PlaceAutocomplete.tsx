import { useEffect, useId, useRef, useState } from 'react';
import { Crosshair, LocateFixed, MapPin, X } from 'lucide-react';
import { fetchGeocodeSuggestions, reverseGeocodeCoords } from '../../api/geocode';
import type { GeocodeSuggestion, PlaceSelection } from '../../api/types';
import { parseCoordinateInput } from '../../utils/validation';

interface PlaceAutocompleteProps {
  id: string;
  label: string;
  placeholder: string;
  value: PlaceSelection | null;
  onSelect: (place: PlaceSelection | null) => void;
  onQueryChange?: (text: string) => void;
  showGpsButton?: boolean;
  isPickingOnMap?: boolean;
  onTogglePickOnMap?: () => void;
  error?: string;
}

export function PlaceAutocomplete({
  id,
  label,
  placeholder,
  value,
  onSelect,
  onQueryChange,
  showGpsButton = false,
  isPickingOnMap = false,
  onTogglePickOnMap,
  error,
}: PlaceAutocompleteProps) {
  const [query, setQuery] = useState(value?.label ?? '');
  const [suggestions, setSuggestions] = useState<GeocodeSuggestion[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [isSearching, setIsSearching] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const listboxId = useId();
  const errorId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const prevValueRef = useRef<PlaceSelection | null>(value);

  useEffect(() => {
    if (value) {
      setQuery(value.label);
      onQueryChange?.(value.label);
      setGpsError(null);
    } else if (prevValueRef.current && query === prevValueRef.current.label) {
      setQuery('');
      onQueryChange?.('');
    }
    prevValueRef.current = value;
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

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
    setGpsError(null);
    onQueryChange?.(text);

    const trimmed = text.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setIsOpen(false);
      setIsSearching(false);
      return;
    }

    const parsedCoords = parseCoordinateInput(trimmed);
    if (parsedCoords) {
      const immediate: GeocodeSuggestion = {
        label: `Coordinates (${parsedCoords.lat.toFixed(4)}, ${parsedCoords.lng.toFixed(4)})`,
        city: '',
        state: '',
        state_code: '',
        lat: parsedCoords.lat,
        lng: parsedCoords.lng,
        timezone_iana: null,
      };
      setSuggestions([immediate]);
      setIsOpen(true);
      setActiveIndex(0);
      setIsSearching(false);

      debounceRef.current = window.setTimeout(() => {
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        reverseGeocodeCoords(parsedCoords.lat, parsedCoords.lng, ctrl.signal)
          .then((resolved) => {
            setSuggestions([resolved, immediate]);
          })
          .catch(() => {
            // Keep instant coordinate option if reverse lookup is unavailable.
          });
      }, 250);
      return;
    }

    setIsSearching(true);
    debounceRef.current = window.setTimeout(() => {
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      fetchGeocodeSuggestions(trimmed, 6, ctrl.signal)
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
    const selection: PlaceSelection = {
      label: item.label,
      lat: item.lat,
      lng: item.lng,
      timezone_iana: item.timezone_iana,
    };
    onSelect(selection);
    setQuery(item.label);
    onQueryChange?.(item.label);
    setSuggestions([]);
    setIsOpen(false);
    setActiveIndex(-1);
    setGpsError(null);
  };

  const handleUseGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('Browser location unavailable — type a city, coordinates, or click Pick map.');
      return;
    }
    setIsLocating(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        reverseGeocodeCoords(pos.coords.latitude, pos.coords.longitude)
          .then((hit) => {
            commitSelection(hit);
          })
          .catch(() => {
            const lat = pos.coords.latitude;
            const lng = pos.coords.longitude;
            commitSelection({
              label: `My Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
              city: '',
              state: '',
              state_code: '',
              lat,
              lng,
              timezone_iana: null,
            });
          })
          .finally(() => {
            setIsLocating(false);
          });
      },
      () => {
        setIsLocating(false);
        setGpsError('Location access denied — type a city, coordinates, or click Pick map.');
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 }
    );
  };

  const displayedError = error ?? gpsError ?? undefined;

  return (
    <div ref={containerRef} className="relative flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-semibold tracking-wide uppercase opacity-80">
          {label}
        </label>
        <div className="flex items-center gap-1">
          {showGpsButton && (
            <button
              type="button"
              disabled={isLocating}
              onClick={handleUseGps}
              aria-label={`Use current GPS location for ${label}`}
              title="Use current GPS location"
              className="inline-flex min-h-7 items-center gap-1 rounded-md border border-slate-300 bg-white/85 px-2 py-0.5 text-[11px] font-medium text-slate-700 transition hover:border-sky-400 hover:text-sky-700 focus-visible:outline-2 focus-visible:outline-sky-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800/85 dark:text-slate-200 dark:hover:text-cyan-300"
            >
              <LocateFixed
                aria-hidden="true"
                className={`h-3 w-3 ${isLocating ? 'animate-spin text-sky-500' : ''}`}
              />
              {isLocating ? 'Locating…' : 'GPS'}
            </button>
          )}
          {onTogglePickOnMap && (
            <button
              type="button"
              aria-pressed={isPickingOnMap}
              data-testid={`${id}-pick-map`}
              onClick={onTogglePickOnMap}
              aria-label={`Pick ${label} on map`}
              title="Click anywhere on the map to set this point"
              className={`inline-flex min-h-7 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition focus-visible:outline-2 focus-visible:outline-sky-500 ${
                isPickingOnMap
                  ? 'border-cyan-500 bg-cyan-500/15 text-[#0369a1] ring-1 ring-cyan-500/40 dark:text-cyan-300'
                  : 'border-slate-300 bg-white/85 text-slate-700 hover:border-sky-400 hover:text-sky-700 dark:border-slate-700 dark:bg-slate-800/85 dark:text-slate-200 dark:hover:text-cyan-300'
              }`}
            >
              <Crosshair aria-hidden="true" className="h-3 w-3" />
              {isPickingOnMap ? 'Click map…' : 'Pick map'}
            </button>
          )}
        </div>
      </div>

      <div className="relative flex items-center">
        <MapPin
          aria-hidden="true"
          className="pointer-events-none absolute left-3 h-4 w-4 text-sky-400"
        />
        <input
          ref={inputRef}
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
          aria-invalid={displayedError ? 'true' : 'false'}
          aria-describedby={displayedError ? errorId : undefined}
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
          className="min-h-12 w-full rounded-xl border border-[#7eaac7] bg-white/95 pr-10 pl-9 text-base text-[#0f2537] placeholder:text-[#5c788e] focus-visible:outline-2 focus-visible:outline-[#0284c7] dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
        />
        {isSearching ? (
          <span
            aria-hidden="true"
            className="absolute right-3 h-3.5 w-3.5 animate-spin rounded-full border-2 border-sky-400 border-t-transparent"
          />
        ) : (
          (query.length > 0 || value) && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setSuggestions([]);
                setIsOpen(false);
                setActiveIndex(-1);
                setGpsError(null);
                onSelect(null);
                onQueryChange?.('');
                inputRef.current?.focus();
              }}
              aria-label={`Clear ${label}`}
              className="absolute right-2 flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-sky-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          )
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
                key={`${item.label}-${item.lat}-${item.lng}-${idx}`}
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

      {displayedError && (
        <p id={errorId} className="text-xs font-medium text-red-500">
          {displayedError}
        </p>
      )}
    </div>
  );
}
