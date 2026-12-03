import { awsDetector } from './aws';
import { azureDetector } from './azure';
import { gcpDetector } from './gcp';
import type { Detector } from './types';

export const DETECTORS: readonly Detector[] = [awsDetector, gcpDetector, azureDetector];

export function detectorForHost(hostname: string): Detector | null {
  return DETECTORS.find((d) => d.matchesHost(hostname.toLowerCase())) ?? null;
}

export type { Detector, DetectContext } from './types';
