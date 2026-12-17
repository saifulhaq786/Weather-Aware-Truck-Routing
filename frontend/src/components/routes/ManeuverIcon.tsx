import {
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  GitFork,
  Merge,
  Navigation,
  RotateCw,
  Undo2,
} from 'lucide-react';

interface ManeuverIconProps {
  maneuver: string;
  className?: string;
}

export function ManeuverIcon({ maneuver, className = 'h-4 w-4' }: ManeuverIconProps) {
  switch (maneuver) {
    case 'depart':
      return <Navigation aria-hidden="true" className={className} />;
    case 'arrive':
      return <Flag aria-hidden="true" className={className} />;
    case 'turn_left':
    case 'sharp_left':
      return <CornerUpLeft aria-hidden="true" className={className} />;
    case 'turn_right':
    case 'sharp_right':
      return <CornerUpRight aria-hidden="true" className={className} />;
    case 'slight_left':
      return <ArrowUpLeft aria-hidden="true" className={className} />;
    case 'slight_right':
      return <ArrowUpRight aria-hidden="true" className={className} />;
    case 'merge':
      return <Merge aria-hidden="true" className={className} />;
    case 'fork_left':
    case 'fork_right':
      return <GitFork aria-hidden="true" className={className} />;
    case 'roundabout':
      return <RotateCw aria-hidden="true" className={className} />;
    case 'uturn':
      return <Undo2 aria-hidden="true" className={className} />;
    default:
      return <ArrowUp aria-hidden="true" className={className} />;
  }
}
