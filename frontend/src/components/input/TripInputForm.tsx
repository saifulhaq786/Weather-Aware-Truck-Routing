import { type FormEvent, useState } from 'react';
import { ArrowUpDown, Navigation } from 'lucide-react';
import { useTripStore } from '../../store/useTripStore';
import { validateTripForm } from '../../utils/validation';
import { DepartureTimePicker } from './DepartureTimePicker';
import { IntervalControl } from './IntervalControl';
import { LoadWeightControl } from './LoadWeightControl';
import { PlaceAutocomplete } from './PlaceAutocomplete';

interface TripInputFormProps {
  onSubmitted?: () => void;
}

export function TripInputForm({ onSubmitted }: TripInputFormProps) {
  const origin = useTripStore((s) => s.origin);
  const destination = useTripStore((s) => s.destination);
  const departureLocal = useTripStore((s) => s.departureLocal);
  const loadWeightLbs = useTripStore((s) => s.loadWeightLbs);
  const intervalMiles = useTripStore((s) => s.intervalMiles);
  const isLoading = useTripStore((s) => s.isLoading);

  const setOrigin = useTripStore((s) => s.setOrigin);
  const setDestination = useTripStore((s) => s.setDestination);
  const swapOriginDestination = useTripStore((s) => s.swapOriginDestination);
  const setDepartureLocal = useTripStore((s) => s.setDepartureLocal);
  const setLoadWeightLbs = useTripStore((s) => s.setLoadWeightLbs);
  const setIntervalMiles = useTripStore((s) => s.setIntervalMiles);
  const runAnalysis = useTripStore((s) => s.runAnalysis);

  const [submittedOnce, setSubmittedOnce] = useState(false);

  const validation = validateTripForm(origin, destination, departureLocal, loadWeightLbs);
  const showErrors = submittedOnce ? validation.errors : {};

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmittedOnce(true);
    if (!validation.valid) return;
    void runAnalysis().then(() => {
      onSubmitted?.();
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="flex flex-col gap-3.5"
      aria-label="Route analysis form"
    >
      <div className="relative flex flex-col gap-2.5">
        <PlaceAutocomplete
          id="trip-origin"
          label="Origin"
          placeholder="City, region, or port (e.g. Cheyenne, Munich)"
          value={origin}
          onSelect={setOrigin}
          error={showErrors.origin}
        />

        <div className="z-10 -my-1.5 flex justify-end pr-1">
          <button
            type="button"
            onClick={swapOriginDestination}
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
          placeholder="City, region, or port (e.g. Salt Lake City, Milan)"
          value={destination}
          onSelect={setDestination}
          error={showErrors.destination}
        />
      </div>

      <DepartureTimePicker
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
        disabled={isLoading}
        data-testid="analyze-routes-btn"
        className="aqua-primary-btn mt-1 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Navigation aria-hidden="true" className="h-4 w-4" />
        {isLoading ? 'Analyzing 3 Corridors & Weather...' : 'Find Safest Route (3 Options)'}
      </button>
    </form>
  );
}
