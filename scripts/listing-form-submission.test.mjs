import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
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

test("both listing forms use the submitter snapshot without an automatic reset", async () => {
  const read = (name) => readFileSync(new URL("../" + name, import.meta.url), "utf8");
  for (const name of ["SellListingForm", "EditListingForm"]) {
    const component = read("src/components/seller/" + name + ".tsx");
    assert.match(component, /onSubmit=\{\s*\(event\)\s*=>\s*submit\(event\s*,/);
    assert.doesNotMatch(component, /<form\s+action=/);
  }
  assert.match(read("src/components/seller/SellListingForm.tsx"), /useListingSubmission\(\s*createListingAction\s*,\s*true\s*\)/);
  assert.match(read("src/components/seller/EditListingForm.tsx"), /useListingSubmission\(\s*updateListingAction\s*\)/);
  const actions = read("src/app/seller/actions.ts");
  assert.match(actions, /\.from\("collection_areas"\)\s*\.select\("id"\)\s*\.eq\("id", areaId\)\.eq\("active", true\)/);

  const { outputText } = ts.transpileModule(read("src/components/seller/useListingSubmission.ts"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  const hooks = { useState: (initial) => [initial, () => {}], useRef: (current) => ({ current }) };
  class DOMFormData extends FormData {
    constructor(form, submitter) {
      super();
      for (const [name, value] of form) this.append(name, value);
      if (submitter?.name) this.append(submitter.name, submitter.value);
    }
  }
  new Function("exports", "require", "FormData", outputText)(exports, (id) => {
    assert.equal(id, "react");
    return hooks;
  }, DOMFormData);

  for (const create of [true, false]) {
    const form = listingForm("business", "pre_order");
    form.delete("intent");
    const original = [...form];
    const calls = [];
    let prevented = 0;
    let finish;
    const { submit } = exports.useListingSubmission(async (_state, data) => {
      calls.push(data);
      if (calls.length === 1) return new Promise((resolve) => { finish = resolve; });
      return { status: "success" };
    }, create);
    const event = (submitter) => ({
      currentTarget: form,
      nativeEvent: { submitter },
      preventDefault() { prevented++; },
    });
    const prepare = (data) => data.set("prepared", "yes");
    const intent = create ? "draft" : "archived";
    const first = submit(event({ name: "intent", value: intent }), prepare);
    await submit(event(null), prepare);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].get("intent"), intent);
    assert.equal(calls[0].get("prepared"), "yes");
    assert.deepEqual([...form], original);
    finish({ status: "error", message: "try again" });
    await first;

    await submit(event(create ? { name: "intent", value: "published" } : null), prepare);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].get("intent"), create ? "published" : null);
    for (const [name, value] of original) assert.equal(calls[1].get(name), value);
    assert.deepEqual([...form], original);

    await submit(event(null), prepare);
    assert.equal(calls.length, create ? 2 : 3);
    assert.equal(prevented, 4);
  }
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
