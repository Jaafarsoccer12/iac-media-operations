type EquipmentLabelRecord = { id: string; assetCode: string; serial?: string };
export function equipmentCategoryPrefix(category: string): string;
export function nextEquipmentAssetId(assets: Array<Pick<EquipmentLabelRecord, "assetCode">>, category: string): string;
export function equipmentLookupValue(raw: string): string;
export function findEquipmentByLabel<T extends EquipmentLabelRecord>(raw: string, assets: T[]): T | null;
