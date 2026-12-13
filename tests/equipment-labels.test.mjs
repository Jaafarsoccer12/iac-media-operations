import test from "node:test";
import assert from "node:assert/strict";
import { equipmentCategoryPrefix, findEquipmentByLabel, nextEquipmentAssetId } from "../src/lib/equipment-labels.mjs";

test("asset IDs use a category prefix and advance from the highest existing ID", () => {
  const assets = [
    { assetCode: "IAC-CAM-001" },
    { assetCode: "IAC-CAM-009" },
    { assetCode: "IAC-AUD-003" },
  ];
  assert.equal(nextEquipmentAssetId(assets, "Camera"), "IAC-CAM-010");
  assert.equal(nextEquipmentAssetId(assets, "Audio"), "IAC-AUD-004");
  assert.equal(nextEquipmentAssetId(assets, "Wiring"), "IAC-WIR-001");
  assert.equal(nextEquipmentAssetId([], "Lighting"), "IAC-LGT-001");
});

test("unknown equipment categories still receive a stable three-character code", () => {
  assert.equal(equipmentCategoryPrefix("Network gear"), "NET");
  assert.equal(equipmentCategoryPrefix(""), "OTH");
});

test("equipment labels resolve QR links, asset IDs, and serial numbers", () => {
  const asset = { id: "asset-uuid", assetCode: "IAC-CAM-014", serial: "SN-88A" };
  const assets = [asset];
  assert.equal(findEquipmentByLabel("IAC-CAM-014", assets), asset);
  assert.equal(findEquipmentByLabel("https://media.example/?equipment=IAC-CAM-014", assets), asset);
  assert.equal(findEquipmentByLabel("IAC-EQUIPMENT:SN-88A", assets), asset);
  assert.equal(findEquipmentByLabel("missing", assets), null);
});
