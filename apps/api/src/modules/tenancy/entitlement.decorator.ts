import { SetMetadata } from '@nestjs/common';

export const REQUIRED_MODULES_KEY = 'm360:required_modules';
export const REQUIRED_FEATURES_KEY = 'm360:required_features';

/** Requires the active tenant to hold an active/trial licence for the specified M360 product module(s). */
export const RequireModule = (...moduleCodes: string[]) => SetMetadata(REQUIRED_MODULES_KEY, moduleCodes);

/** Requires the active tenant to have the specified product feature entitlement(s) enabled. */
export const RequireFeature = (...featureCodes: string[]) => SetMetadata(REQUIRED_FEATURES_KEY, featureCodes);
