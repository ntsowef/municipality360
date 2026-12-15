export type ExportCellValue = string | number | boolean | null | undefined;

export interface ExportSheetSection {
  /** Excel worksheet name (<= 31 chars, no invalid sheet characters). */
  sheet: string;
  headers: readonly string[];
  rows: readonly (readonly ExportCellValue[])[];
}
