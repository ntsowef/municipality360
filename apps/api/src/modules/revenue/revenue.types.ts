import { ArgsType, Field, Float, ID, InputType, Int, ObjectType, registerEnumType } from '@nestjs/graphql';
import {
  AccountHolderType,
  AccountPropertyRelationship,
  CustomerAccountStatus,
  MeterKind,
  MeterStatus,
  PropertyCategory,
  TariffComponentKind,
  TariffVersionStatus,
  UtilityServiceType,
} from '@m360/database';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Decimal } from 'decimal.js';

import { connectionOf, PageArgs } from '../../common/graphql/pagination.js';

registerEnumType(AccountHolderType, {
  name: 'AccountHolderType',
  description: 'Classification of a municipal customer account holder.',
});
registerEnumType(CustomerAccountStatus, {
  name: 'CustomerAccountStatus',
  description: 'Operational status of a municipal customer account.',
});
registerEnumType(PropertyCategory, {
  name: 'PropertyCategory',
  description: 'MPRA / municipal valuation roll property category.',
});
registerEnumType(AccountPropertyRelationship, {
  name: 'AccountPropertyRelationship',
  description: 'Effective-dated relationship between a customer account and a property parcel.',
});
registerEnumType(UtilityServiceType, {
  name: 'UtilityServiceType',
  description: 'Municipal utility or rates service category.',
});
registerEnumType(MeterKind, {
  name: 'MeterKind',
  description: 'Metering hardware/billing class (conventional, prepaid, smart AMI, bulk check).',
});
registerEnumType(MeterStatus, {
  name: 'MeterStatus',
  description: 'Operational status of a municipal utility meter.',
});
registerEnumType(TariffVersionStatus, {
  name: 'TariffVersionStatus',
  description: 'Lifecycle status of an effective-dated tariff schedule version.',
});
registerEnumType(TariffComponentKind, {
  name: 'TariffComponentKind',
  description: 'Calculation component kind inside a tariff schedule version.',
});

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL_STR_RE = /^\d+(?:\.\d{1,6})?$/;

// ---------------------------------------------------------------------------
// Output ObjectTypes (explicit DTOs — never expose Prisma models)
// ---------------------------------------------------------------------------

@ObjectType('RevenueOverview')
export class RevenueOverviewType {
  @Field(() => Int) totalAccounts!: number;
  @Field(() => Int) activeAccounts!: number;
  @Field(() => Int) indigentFlaggedAccounts!: number;
  @Field(() => Int) unlinkedAccounts!: number;
  @Field(() => Int) totalProperties!: number;
  @Field(() => Int) totalMeters!: number;
  @Field(() => Int) activeMeters!: number;
  @Field(() => Int) unlinkedMeters!: number;
  @Field(() => Int) faultyMeters!: number;
  @Field(() => Int) totalTariffs!: number;
  @Field(() => Int) activeTariffVersions!: number;
  @Field(() => Boolean) hasSyntheticData!: boolean;
}

@ObjectType('RevenueAccountPropertyLink')
export class RevenueAccountPropertyLinkType {
  @Field(() => ID) id!: string;
  @Field(() => ID) propertyReferenceId!: string;
  @Field() propertyKey!: string;
  @Field() erfNumber!: string;
  @Field(() => String, { nullable: true }) suburb!: string | null;
  @Field(() => AccountPropertyRelationship) relationshipType!: AccountPropertyRelationship;
  @Field() effectiveFrom!: string;
  @Field(() => String, { nullable: true }) effectiveTo!: string | null;
  @Field(() => Boolean) isPrimary!: boolean;
}

@ObjectType('RevenueAccountMeterSummary')
export class RevenueAccountMeterSummaryType {
  @Field(() => ID) id!: string;
  @Field() meterNumber!: string;
  @Field(() => UtilityServiceType) serviceType!: UtilityServiceType;
  @Field(() => MeterKind) meterKind!: MeterKind;
  @Field(() => MeterStatus) status!: MeterStatus;
  @Field() unitOfMeasure!: string;
  @Field(() => String, { nullable: true }) tariffCode!: string | null;
}

@ObjectType('RevenueCustomerAccount')
export class RevenueCustomerAccountType {
  @Field(() => ID) id!: string;
  @Field() accountNumber!: string;
  @Field({
    description: 'POPIA-masked by default; unmasked only when explicitly requested with revenue:unmask.',
  })
  accountHolderDisplay!: string;
  @Field(() => Boolean) isHolderMasked!: boolean;
  @Field(() => AccountHolderType) accountHolderType!: AccountHolderType;
  @Field(() => CustomerAccountStatus) status!: CustomerAccountStatus;
  @Field(() => String, { nullable: true }) wardCode!: string | null;
  @Field(() => String, { nullable: true }) creditControlStatus!: string | null;
  @Field(() => Boolean) isIndigentFlagged!: boolean;
  @Field() effectiveFrom!: string;
  @Field(() => String, { nullable: true }) effectiveTo!: string | null;
  @Field(() => String, { nullable: true }) sourceRecordRef!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => [RevenueAccountPropertyLinkType]) propertyLinks!: RevenueAccountPropertyLinkType[];
  @Field(() => [RevenueAccountMeterSummaryType]) meters!: RevenueAccountMeterSummaryType[];
  @Field() createdAt!: Date;
  @Field() updatedAt!: Date;
}

export const RevenueCustomerAccountConnection = connectionOf(
  RevenueCustomerAccountType,
  'RevenueCustomerAccount',
);

@ObjectType('RevenuePropertyReference')
export class RevenuePropertyReferenceType {
  @Field(() => ID) id!: string;
  @Field() propertyKey!: string;
  @Field() erfNumber!: string;
  @Field(() => String, { nullable: true }) portionNumber!: string | null;
  @Field(() => String, { nullable: true }) suburb!: string | null;
  @Field(() => String, { nullable: true }) wardCode!: string | null;
  @Field(() => PropertyCategory) propertyCategory!: PropertyCategory;
  @Field(() => Decimal, { nullable: true }) marketValuationZar!: string | null;
  @Field(() => String, { nullable: true }) valuationEffectiveDate!: string | null;
  @Field(() => Decimal, { nullable: true }) extentSqm!: string | null;
  @Field(() => Float, { nullable: true }) latitude!: number | null;
  @Field(() => Float, { nullable: true }) longitude!: number | null;
  @Field() effectiveFrom!: string;
  @Field(() => String, { nullable: true }) effectiveTo!: string | null;
  @Field(() => String, { nullable: true }) sourceRecordRef!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

export const RevenuePropertyReferenceConnection = connectionOf(
  RevenuePropertyReferenceType,
  'RevenuePropertyReference',
);

@ObjectType('RevenueMeter')
export class RevenueMeterType {
  @Field(() => ID) id!: string;
  @Field() meterNumber!: string;
  @Field(() => UtilityServiceType) serviceType!: UtilityServiceType;
  @Field(() => MeterKind) meterKind!: MeterKind;
  @Field(() => MeterStatus) status!: MeterStatus;
  @Field() unitOfMeasure!: string;
  @Field(() => Decimal) multiplier!: string;
  @Field(() => ID, { nullable: true }) customerAccountId!: string | null;
  @Field(() => String, { nullable: true }) accountNumber!: string | null;
  @Field(() => String, { nullable: true }) accountHolderMasked!: string | null;
  @Field(() => ID, { nullable: true }) propertyReferenceId!: string | null;
  @Field(() => String, { nullable: true }) propertyKey!: string | null;
  @Field(() => String, { nullable: true }) propertySuburb!: string | null;
  @Field(() => ID, { nullable: true }) tariffId!: string | null;
  @Field(() => String, { nullable: true }) tariffCode!: string | null;
  @Field(() => String, { nullable: true }) tariffName!: string | null;
  @Field(() => Date, { nullable: true }) installedAt!: Date | null;
  @Field(() => Date, { nullable: true }) decommissionedAt!: Date | null;
  @Field(() => String, { nullable: true }) sourceRecordRef!: string | null;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
}

export const RevenueMeterConnection = connectionOf(RevenueMeterType, 'RevenueMeter');

@ObjectType('RevenueTariffComponent')
export class RevenueTariffComponentType {
  @Field(() => ID) id!: string;
  @Field(() => Int) sortOrder!: number;
  @Field(() => TariffComponentKind) componentKind!: TariffComponentKind;
  @Field() label!: string;
  @Field(() => Decimal, { nullable: true }) tierMinUnits!: string | null;
  @Field(() => Decimal, { nullable: true }) tierMaxUnits!: string | null;
  @Field(() => Decimal) rateZar!: string;
  @Field() unitOfMeasure!: string;
  @Field(() => Boolean) isVatExempt!: boolean;
  @Field(() => String, { nullable: true }) seasonCode!: string | null;
}

@ObjectType('RevenueTariffVersion')
export class RevenueTariffVersionType {
  @Field(() => ID) id!: string;
  @Field(() => Int) versionNumber!: number;
  @Field(() => TariffVersionStatus) status!: TariffVersionStatus;
  @Field() effectiveFrom!: string;
  @Field(() => String, { nullable: true }) effectiveTo!: string | null;
  @Field(() => Decimal) vatRatePct!: string;
  @Field(() => String, { nullable: true }) councilResolutionRef!: string | null;
  @Field() scheduleSha256!: string;
  @Field(() => String, { nullable: true }) approvedBy!: string | null;
  @Field(() => Date, { nullable: true }) approvedAt!: Date | null;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => [RevenueTariffComponentType]) components!: RevenueTariffComponentType[];
}

@ObjectType('RevenueTariff')
export class RevenueTariffType {
  @Field(() => ID) id!: string;
  @Field() code!: string;
  @Field() name!: string;
  @Field(() => UtilityServiceType) serviceType!: UtilityServiceType;
  @Field(() => AccountHolderType) customerCategory!: AccountHolderType;
  @Field() unitOfMeasure!: string;
  @Field(() => String, { nullable: true }) description!: string | null;
  @Field(() => Boolean) isActive!: boolean;
  @Field(() => Boolean) isSynthetic!: boolean;
  @Field(() => Int) version!: number;
  @Field(() => [RevenueTariffVersionType]) versions!: RevenueTariffVersionType[];
}

@ObjectType('RevenueTariffQuoteLine')
export class RevenueTariffQuoteLineType {
  @Field(() => Int) sortOrder!: number;
  @Field(() => TariffComponentKind) componentKind!: TariffComponentKind;
  @Field() label!: string;
  @Field(() => Decimal) unitsCharged!: string;
  @Field(() => Decimal) rateZar!: string;
  @Field(() => Boolean) isVatExempt!: boolean;
  @Field(() => Decimal) amountExclVatZar!: string;
  @Field(() => Decimal) vatAmountZar!: string;
  @Field(() => Decimal) amountInclVatZar!: string;
}

@ObjectType('RevenueTariffQuote')
export class RevenueTariffQuoteType {
  @Field() tariffCode!: string;
  @Field() tariffName!: string;
  @Field(() => UtilityServiceType) serviceType!: UtilityServiceType;
  @Field(() => Int) versionNumber!: number;
  @Field() effectiveFrom!: string;
  @Field(() => String, { nullable: true }) effectiveTo!: string | null;
  @Field() scheduleSha256!: string;
  @Field() asOfDate!: string;
  @Field(() => Decimal) consumptionUnits!: string;
  @Field() unitOfMeasure!: string;
  @Field(() => Decimal) vatRatePct!: string;
  @Field(() => [RevenueTariffQuoteLineType]) lines!: RevenueTariffQuoteLineType[];
  @Field(() => Decimal) subtotalExclVatZar!: string;
  @Field(() => Decimal) totalVatZar!: string;
  @Field(() => Decimal) totalInclVatZar!: string;
}

@ObjectType('RevenueValidationRejection')
export class RevenueValidationRejectionType {
  @Field() entityType!: string;
  @Field() sourceRecordRef!: string;
  @Field(() => [String]) issues!: string[];
}

@ObjectType('RevenueSyntheticImportResult')
export class RevenueSyntheticImportResultType {
  @Field() metroCode!: string;
  @Field() lineageBatchId!: string;
  @Field(() => Int) accountsImported!: number;
  @Field(() => Int) propertiesImported!: number;
  @Field(() => Int) linksImported!: number;
  @Field(() => Int) metersImported!: number;
  @Field(() => Int) tariffsImported!: number;
  @Field(() => Int) tariffVersionsImported!: number;
  @Field(() => Int) rejectedCount!: number;
  @Field(() => [RevenueValidationRejectionType]) rejections!: RevenueValidationRejectionType[];
  @Field(() => Boolean) isSynthetic!: boolean;
}

// ---------------------------------------------------------------------------
// Query Args & Mutation Inputs (strictly validated by class-validator)
// ---------------------------------------------------------------------------

@ArgsType()
export class RevenueCustomerAccountsArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string | null;

  @Field(() => CustomerAccountStatus, { nullable: true })
  @IsOptional()
  @IsEnum(CustomerAccountStatus)
  status?: CustomerAccountStatus | null;

  @Field(() => AccountHolderType, { nullable: true })
  @IsOptional()
  @IsEnum(AccountHolderType)
  holderType?: AccountHolderType | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  wardCode?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  includeUnmasked = false;
}

@ArgsType()
export class RevenuePropertiesArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string | null;

  @Field(() => PropertyCategory, { nullable: true })
  @IsOptional()
  @IsEnum(PropertyCategory)
  category?: PropertyCategory | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  wardCode?: string | null;
}

@ArgsType()
export class RevenueMetersArgs extends PageArgs {
  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string | null;

  @Field(() => UtilityServiceType, { nullable: true })
  @IsOptional()
  @IsEnum(UtilityServiceType)
  serviceType?: UtilityServiceType | null;

  @Field(() => MeterKind, { nullable: true })
  @IsOptional()
  @IsEnum(MeterKind)
  meterKind?: MeterKind | null;

  @Field(() => MeterStatus, { nullable: true })
  @IsOptional()
  @IsEnum(MeterStatus)
  status?: MeterStatus | null;

  @Field(() => Boolean, { nullable: true })
  @IsOptional()
  @IsBoolean()
  unlinkedOnly?: boolean | null;
}

@ArgsType()
export class RevenueTariffsArgs {
  @Field(() => UtilityServiceType, { nullable: true })
  @IsOptional()
  @IsEnum(UtilityServiceType)
  serviceType?: UtilityServiceType | null;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  activeOnly = true;
}

@InputType()
export class UpsertRevenueCustomerAccountInput {
  @Field()
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  accountNumber!: string;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  accountHolderName!: string;

  @Field(() => AccountHolderType)
  @IsEnum(AccountHolderType)
  accountHolderType!: AccountHolderType;

  @Field(() => CustomerAccountStatus, { defaultValue: CustomerAccountStatus.active })
  @IsOptional()
  @IsEnum(CustomerAccountStatus)
  status: CustomerAccountStatus = CustomerAccountStatus.active;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  wardCode?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  creditControlStatus?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isIndigentFlagged = false;

  @Field()
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveFrom!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveTo?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  sourceRecordRef?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class UpsertRevenuePropertyInput {
  @Field()
  @IsString()
  @MinLength(3)
  @MaxLength(80)
  propertyKey!: string;

  @Field()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  erfNumber!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  portionNumber?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  suburb?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  wardCode?: string | null;

  @Field(() => PropertyCategory)
  @IsEnum(PropertyCategory)
  propertyCategory!: PropertyCategory;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_STR_RE)
  marketValuationZar?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_RE)
  valuationEffectiveDate?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_STR_RE)
  extentSqm?: string | null;

  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number | null;

  @Field(() => Float, { nullable: true })
  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number | null;

  @Field()
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveFrom!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveTo?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  sourceRecordRef?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class UpsertRevenueMeterInput {
  @Field()
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  meterNumber!: string;

  @Field(() => UtilityServiceType)
  @IsEnum(UtilityServiceType)
  serviceType!: UtilityServiceType;

  @Field(() => MeterKind)
  @IsEnum(MeterKind)
  meterKind!: MeterKind;

  @Field(() => MeterStatus, { defaultValue: MeterStatus.active })
  @IsOptional()
  @IsEnum(MeterStatus)
  status: MeterStatus = MeterStatus.active;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  accountNumber?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  propertyKey?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  tariffCode?: string | null;

  @Field()
  @IsString()
  @MinLength(1)
  @MaxLength(24)
  unitOfMeasure!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_STR_RE)
  multiplier?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  sourceRecordRef?: string | null;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class RevenueTariffComponentInput {
  @Field(() => Int)
  @IsInt()
  @Min(1)
  @Max(100)
  sortOrder!: number;

  @Field(() => TariffComponentKind)
  @IsEnum(TariffComponentKind)
  componentKind!: TariffComponentKind;

  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  label!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_STR_RE)
  tierMinUnits?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_STR_RE)
  tierMaxUnits?: string | null;

  @Field(() => String)
  @IsString()
  @Matches(DECIMAL_STR_RE)
  rateZar!: string;

  @Field()
  @IsString()
  @MinLength(1)
  @MaxLength(24)
  unitOfMeasure!: string;

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isVatExempt = false;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  seasonCode?: string | null;
}

@InputType()
export class CreateRevenueTariffInput {
  @Field()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  code!: string;

  @Field()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  name!: string;

  @Field(() => UtilityServiceType)
  @IsEnum(UtilityServiceType)
  serviceType!: UtilityServiceType;

  @Field(() => AccountHolderType)
  @IsEnum(AccountHolderType)
  customerCategory!: AccountHolderType;

  @Field()
  @IsString()
  @MinLength(1)
  @MaxLength(24)
  unitOfMeasure!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @Field(() => Int, { defaultValue: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  versionNumber = 1;

  @Field(() => TariffVersionStatus, { defaultValue: TariffVersionStatus.active })
  @IsOptional()
  @IsEnum(TariffVersionStatus)
  status: TariffVersionStatus = TariffVersionStatus.active;

  @Field()
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveFrom!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(ISO_DATE_RE)
  effectiveTo?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_STR_RE)
  vatRatePct?: string | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  councilResolutionRef?: string | null;

  @Field(() => [RevenueTariffComponentInput])
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => RevenueTariffComponentInput)
  components!: RevenueTariffComponentInput[];

  @Field(() => Boolean, { defaultValue: false })
  @IsOptional()
  @IsBoolean()
  isSynthetic = false;
}

@InputType()
export class CalculateRevenueTariffQuoteInput {
  @Field(() => ID)
  @IsUUID()
  tariffId!: string;

  @Field({ description: 'Billing/consumption date in YYYY-MM-DD format.' })
  @IsString()
  @Matches(ISO_DATE_RE)
  asOfDate!: string;

  @Field(() => String, { description: 'Consumption units (exact decimal string).' })
  @IsString()
  @Matches(DECIMAL_STR_RE)
  consumptionUnits!: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_STR_RE)
  maxDemandUnits?: string | null;

  @Field(() => Int, { defaultValue: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(36)
  billingPeriods = 1;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  seasonCode?: string | null;
}

@InputType()
export class ImportSyntheticRevenueBaselineInput {
  @Field(() => Int, { defaultValue: 12 })
  @IsOptional()
  @IsInt()
  @Min(4)
  @Max(100)
  accountCount = 12;

  @Field(() => Boolean, { defaultValue: true })
  @IsOptional()
  @IsBoolean()
  includeInvalidSamples = true;
}
