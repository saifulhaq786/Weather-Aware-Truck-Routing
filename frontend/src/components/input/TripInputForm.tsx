import { type FormEvent, useEffect, useState } from 'react';
import { ArrowUpDown, Navigation, RotateCcw } from 'lucide-react';
import { fetchGeocodeSuggestions } from '../../api/geocode';
import type { PlaceSelection } from '../../api/types';
import { useTripStore } from '../../store/useTripStore';
import { parseCoordinateInput, validateTripForm } from '../../utils/validation';
import { DepartureTimePicker } from './DepartureTimePicker';
import { IntervalControl } from './IntervalControl';
import { LoadWeightControl } from './LoadWeightControl';
import { PlaceAutocomplete } from './PlaceAutocomplete';

interface TripInputFormProps {
  onSubmitted?: () => void;
}

async function resolveLocationInput(
  selected: PlaceSelection | null,
  rawText: string
): Promise<{ place: PlaceSelection | null; error?: string }> {
  if (selected) return { place: selected };
  const trimmed = rawText.trim();
  if (trimmed.length < 2) {
    return { place: null, error: 'Enter a city, port, highway, or coordinates.' };
  }
  const coords = parseCoordinateInput(trimmed);
  if (coords) {
    return { place: coords };
  }
  try {
    const items = await fetchGeocodeSuggestions(trimmed, 1);
    const first = items[0];
    if (first) {
      return {
        place: {
          label: first.label,
          lat: first.lat,
          lng: first.lng,
          timezone_iana: first.timezone_iana,
        },
      };
    }
    return {
      place: null,
      error: `No match for "${trimmed}". Choose a suggestion or click Pick map.`,
    };
  } catch {
    return {
      place: null,
      error: 'Could not look up location right now — select from list or enter lat, lng.',
    };
  }
}

export function TripInputForm({ onSubmitted }: TripInputFormProps) {
  const origin = useTripStore((s) => s.origin);
  const destination = useTripStore((s) => s.destination);
  const departureMode = useTripStore((s) => s.departureMode);
  const departureLocal = useTripStore((s) => s.departureLocal);
  const loadWeightLbs = useTripStore((s) => s.loadWeightLbs);
  const intervalMiles = useTripStore((s) => s.intervalMiles);
  const isLoading = useTripStore((s) => s.isLoading);
  const mapPickTarget = useTripStore((s) => s.mapPickTarget);
  const analysis = useTripStore((s) => s.analysis);

  const setOrigin = useTripStore((s) => s.setOrigin);
  const setDestination = useTripStore((s) => s.setDestination);
  const swapOriginDestination = useTripStore((s) => s.swapOriginDestination);
  const setDepartureMode = useTripStore((s) => s.setDepartureMode);
  const setDepartureLocal = useTripStore((s) => s.setDepartureLocal);
  const setLoadWeightLbs = useTripStore((s) => s.setLoadWeightLbs);
  const setIntervalMiles = useTripStore((s) => s.setIntervalMiles);
  const setMapPickTarget = useTripStore((s) => s.setMapPickTarget);
  const runAnalysis = useTripStore((s) => s.runAnalysis);
  const resetTrip = useTripStore((s) => s.resetTrip);

  const [submittedOnce, setSubmittedOnce] = useState(false);
  const [originText, setOriginText] = useState(origin?.label ?? '');
  const [destinationText, setDestinationText] = useState(destination?.label ?? '');
  const [isResolving, setIsResolving] = useState(false);
  const [resolveErrors, setResolveErrors] = useState<{ origin?: string; destination?: string }>({});

  useEffect(() => {
    if (origin) {
      setOriginText(origin.label);
      setResolveErrors((prev) => (prev.origin ? { ...prev, origin: undefined } : prev));
    }
  }, [origin]);

  useEffect(() => {
    if (destination) {
      setDestinationText(destination.label);
      setResolveErrors((prev) => (prev.destination ? { ...prev, destination: undefined } : prev));
    }
  }, [destination]);

  const validation = validateTripForm(
    origin,
    destination,
    departureLocal,
    loadWeightLbs,
    departureMode
  );
  const showErrors = submittedOnce
    ? {
        ...validation.errors,
        ...(resolveErrors.origin ? { origin: resolveErrors.origin } : {}),
        ...(resolveErrors.destination ? { destination: resolveErrors.destination } : {}),
      }
    : {};

  const handleSwap = () => {
    const prevO = originText;
    const prevD = destinationText;
    setOriginText(prevD);
    setDestinationText(prevO);
    setResolveErrors({});
    swapOriginDestination();
  };

  const handleReset = () => {
    setOriginText('');
    setDestinationText('');
    setResolveErrors({});
    setSubmittedOnce(false);
    resetTrip();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmittedOnce(true);

    let resolvedOrigin = origin;
    let resolvedDestination = destination;

    if (!resolvedOrigin || !resolvedDestination) {
      setIsResolving(true);
      const [oRes, dRes] = await Promise.all([
        resolveLocationInput(resolvedOrigin, originText),
        resolveLocationInput(resolvedDestination, destinationText),
      ]);
      setIsResolving(false);

      if (oRes.place && !resolvedOrigin) setOrigin(oRes.place);
      if (dRes.place && !resolvedDestination) setDestination(dRes.place);
      setResolveErrors({ origin: oRes.error, destination: dRes.error });

      resolvedOrigin = oRes.place;
      resolvedDestination = dRes.place;
      if (!resolvedOrigin || !resolvedDestination) return;
    }

    const postResolveValidation = validateTripForm(
      resolvedOrigin,
      resolvedDestination,
      departureLocal,
      loadWeightLbs,
      departureMode
    );
    if (!postResolveValidation.valid) return;

    await runAnalysis();
    onSubmitted?.();
  };

  const hasAnyInput = Boolean(origin || destination || originText || destinationText || analysis);

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      noValidate
      className="flex flex-col gap-3.5"
      aria-label="Route analysis form"
    >
      <div className="relative flex flex-col gap-2.5">
        <PlaceAutocomplete
          id="trip-origin"
          label="Origin"
          placeholder="Any city, address, port, or lat, lng"
          value={origin}
          onSelect={(place) => {
            setOrigin(place);
            if (place) {
              setOriginText(place.label);
              setResolveErrors((prev) => ({ ...prev, origin: undefined }));
            }
          }}
          onQueryChange={(text) => {
            setOriginText(text);
            setResolveErrors((prev) => (prev.origin ? { ...prev, origin: undefined } : prev));
          }}
          showGpsButton
          isPickingOnMap={mapPickTarget === 'origin'}
          onTogglePickOnMap={() => setMapPickTarget(mapPickTarget === 'origin' ? null : 'origin')}
          error={showErrors.origin}
        />

        <div className="z-10 -my-1.5 flex items-center justify-end gap-1.5 pr-1">
          {hasAnyInput && (
            <button
              type="button"
              onClick={handleReset}
              aria-label="Clear route inputs"
              className="inline-flex min-h-8 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 shadow-xs hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
            >
              <RotateCcw aria-hidden="true" className="h-3 w-3" />
              New Trip
            </button>
          )}
          <button
            type="button"
            onClick={handleSwap}
            aria-label="Swap origin and destination"
            className="inline-flex min-h-8 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 shadow-xs hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <ArrowUpDown aria-hidden="true" className="h-3.5 w-3.5" />
            Swap
          </button>
        </div>

        <PlaceAutocomplete
          id="trip-destination"
          label="Destination"
          placeholder="Any city, address, port, or lat, lng"
          value={destination}
          onSelect={(place) => {
            setDestination(place);
            if (place) {
              setDestinationText(place.label);
              setResolveErrors((prev) => ({ ...prev, destination: undefined }));
            }
          }}
          onQueryChange={(text) => {
            setDestinationText(text);
            setResolveErrors((prev) =>
              prev.destination ? { ...prev, destination: undefined } : prev
            );
          }}
          isPickingOnMap={mapPickTarget === 'destination'}
          onTogglePickOnMap={() =>
            setMapPickTarget(mapPickTarget === 'destination' ? null : 'destination')
          }
          error={showErrors.destination}
        />
      </div>

      <DepartureTimePicker
        mode={departureMode}
        onModeChange={setDepartureMode}
        value={departureLocal}
        onChange={setDepartureLocal}
        originTimezone={origin?.timezone_iana}
        error={showErrors.departure}
        softWarning={validation.softWarning}
      />

      <LoadWeightControl
        value={loadWeightLbs}
        onChange={setLoadWeightLbs}
        error={showErrors.loadWeight}
      />

      <IntervalControl value={intervalMiles} onChange={setIntervalMiles} />

      <button
        type="submit"
        disabled={isLoading || isResolving}
        data-testid="analyze-routes-btn"
        className="aqua-primary-btn mt-1 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Navigation aria-hidden="true" className="h-4 w-4" />
        {isResolving
          ? 'Resolving Locations...'
          : isLoading
            ? 'Analyzing 3 Corridors & Weather...'
            : 'Find Safest Route (3 Options)'}
      </button>
    </form>
  );
}
