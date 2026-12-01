import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readFoodForm } from "../src/lib/food.ts";
import { validateListingEditInput } from "../src/lib/seller/listing-edit.ts";
import { validateListingInput } from "../src/lib/seller/validation.ts";

function listingForm(listingType, availabilityMode) {
  const form = new FormData();
  for (const [name, value] of Object.entries({
    intent: "published", listingType, categoryId: listingType === "service" ? "services" : "food",
    title: "Campus listing", description: "Listing information remains intact after an error.",
    priceRm: "12.00", quantity: "3", condition: "Like New", collectionAreaId: "campus-b",
    rulesAcknowledged: "on", availabilityMode, packagedFoodAcknowledged: "on",
    preorderCloseAt: "2030-01-01T08:00", collectionDate: "2030-01-01",
    collectionStart: "09:00", collectionEnd: "10:00", variantsJson: '[{"priceRm":"12.00","quantity":"3"}]',
  })) form.set(name, value);
  form.append("photos", new File(["photo"], "photo.jpg", { type: "image/jpeg" }));
  return form;
}

function check(form, edit) {
  const get = (key) => form.get(key) ?? "";
  const input = {
    listingType: get("listingType"), categoryId: get("categoryId"), title: get("title"),
    description: get("description"), priceRm: get("priceRm"), quantity: get("quantity"),
    condition: get("condition"), collectionAreaId: get("collectionAreaId"), status: get("intent"),
    rulesAcknowledged: get("rulesAcknowledged") === "on", allowOffers: false, hasVariants: false,
  };
  return edit ? validateListingEditInput({ ...input, currentStatus: "draft", targetStatus: input.status,
    currentReservedQuantity: 0, keptPhotoPaths: [], newPhotoCount: form.getAll("photos").length,
    existingVariants: [], referencedVariantIds: new Set(), optionGroups: [], variants: [],
  }) : validateListingInput(input);
}

test("create and edit accept complete listings and reject missing required fields", () => {
  const now = Date.parse("2026-11-27T00:00Z");
  for (const edit of [false, true]) {
    for (const [type, mode] of [["preloved", "ready"], ["business", "ready"], ["food", "ready"], ["food", "pre_order"], ["service", "ready"]]) {
      const form = listingForm(type, mode);
      assert.equal(check(form, edit).ok, true);
      assert.equal(check(form, edit).data.collectionAreaId, "campus-b");
      assert.equal(readFoodForm(form, type === "food", true, now).error, null);
      form.delete("rulesAcknowledged");
      assert.match(check(form, edit).error, /campus marketplace listing rules/i);
      form.set("rulesAcknowledged", "on");
      form.delete("collectionAreaId");
      if (type === "service") assert.equal(check(form, edit).ok, true);
      else assert.match(check(form, edit).error, /select a campus collection area/i);
    }
  }
});

test("a corrected resubmission keeps the original listing payload and requires packaged acknowledgement", () => {
  const form = listingForm("food", "ready");
  form.set("priceRm", "1.00");
  const original = Object.fromEntries(form);
  for (const edit of [false, true]) assert.equal(check(form, edit).ok, false);
  assert.deepEqual(Object.fromEntries(form), original);
  form.set("priceRm", "12.00");
  for (const edit of [false, true]) assert.equal(check(form, edit).ok, true);
  assert.deepEqual(Object.fromEntries(form), { ...original, priceRm: "12.00" });
  form.delete("packagedFoodAcknowledged");
  assert.match(readFoodForm(form, true, true).error, /packaged food acknowledgment/i);
});

test("both listing forms use the submitter snapshot without an automatic reset", () => {
  const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
  for (const name of ["SellListingForm", "EditListingForm"]) {
    const component = read(`src/components/seller/${name}.tsx`);
    assert.match(component, /onSubmit=\{\(event\) => submit\(event,/);
    assert.doesNotMatch(component, /<form\s+action=/);
  }
  const hook = read("src/components/seller/useListingSubmission.ts");
  assert.match(hook, /preventDefault\(\)[\s\S]*?if \(submitting\.current\) return/);
  assert.match(hook, /new FormData\(event\.currentTarget, \(event\.nativeEvent as SubmitEvent\)\.submitter\)/);
  assert.match(hook, /keepLocked = lockAfterSuccess && result\.status === "success"/);
  assert.match(read("src/components/seller/SellListingForm.tsx"), /useListingSubmission\(createListingAction, true\)/);
  const actions = read("src/app/seller/actions.ts");
  assert.match(actions, /\.from\("collection_areas"\)\.select\("id"\)\s*\.eq\("id", areaId\)\.eq\("active", true\)/);
});

test("the edit form's default submitter preserves the listing status", () => {
  const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
  const form = read("src/components/seller/EditListingForm.tsx").split("</form>")[0];
  const defaultSubmitter = form.match(/<button\s+type="submit"[^>]*>/)?.[0];
  assert.ok(defaultSubmitter);
  assert.match(defaultSubmitter, /\bhidden\b/);
  assert.doesNotMatch(defaultSubmitter, /\bname=/);
  assert.match(form, /name="intent"\s+value="archived"/);

  const actions = read("src/app/seller/actions.ts");
  assert.match(actions, /formData\.get\("intent"\) \?\? existing\.status/);
});
