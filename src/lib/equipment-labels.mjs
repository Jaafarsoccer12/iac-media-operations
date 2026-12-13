const categoryPrefixes = [
  [/camera|camcorder|photograph|photo|ptz/i, "CAM"],
  [/audio|microphone|speaker/i, "AUD"],
  [/wire|cable/i, "WIR"],
  [/video|stream/i, "VID"],
  [/light/i, "LGT"],
  [/other|misc/i, "OTH"],
];

export function equipmentCategoryPrefix(category) {
  const value = String(category ?? "").trim();
  const match = categoryPrefixes.find(([pattern]) => pattern.test(value));
  if (match) return match[1];
  const letters = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return (letters.slice(0, 3) || "OTH").padEnd(3, "X");
}

export function nextEquipmentAssetId(assets, category) {
  const prefix = `IAC-${equipmentCategoryPrefix(category)}-`;
  const expression = new RegExp(`^${prefix}(\\d+)$`, "i");
  const lastUsed = assets.reduce((highest, asset) => {
    const match = String(asset.assetCode ?? "").trim().match(expression);
    return match ? Math.max(highest, Number(match[1])) : highest;
  }, 0);
  return `${prefix}${String(lastUsed + 1).padStart(3, "0")}`;
}

export function equipmentLookupValue(raw) {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  try {
    const url = new URL(value, "https://iac.invalid");
    const queryValue = url.searchParams.get("equipment")
      ?? url.searchParams.get("asset")
      ?? url.searchParams.get("assetId")
      ?? url.searchParams.get("code");
    if (queryValue) return queryValue.trim();
  } catch {
    // Plain scanned IDs and serial numbers are expected input too.
  }
  return value.replace(/^iac-equipment:/i, "").trim();
}

export function findEquipmentByLabel(raw, assets) {
  const lookup = equipmentLookupValue(raw).toLocaleLowerCase();
  if (!lookup) return null;
  return assets.find((asset) => [asset.id, asset.assetCode, asset.serial]
    .some((candidate) => String(candidate ?? "").trim().toLocaleLowerCase() === lookup)) ?? null;
}
