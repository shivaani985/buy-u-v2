import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
import * as validation from "../src/lib/auth/validation.ts";
import * as inStock from "../src/lib/marketplace/in-stock.ts";

const source = readFileSync(new URL("../src/app/auth/actions.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});

function registration(error = null) {
  const calls = [];
  const dependencies = {
    "next/cache": {},
    "next/headers": { headers: async () => new Headers({ host: "localhost:3000" }) },
    "next/navigation": {},
    "@/lib/auth/validation": validation,
    "@/lib/marketplace/in-stock": inStock,
    "@/lib/supabase/server": {
      createSupabaseServerClient: async () => ({
        auth: { signUp: async (request) => { calls.push(request); return { error }; } },
      }),
    },
  };
  const exports = {};
  new Function("exports", "require", outputText)(exports, (id) => {
    assert.ok(Object.hasOwn(dependencies, id), id);
    return dependencies[id];
  });
  return {
    calls,
    async submit(values = {}) {
      const form = new FormData();
      for (const [key, value] of Object.entries({
        email: "student@iluv.ums.edu.my", displayName: "Campus Student",
        password: "local-test-password", confirmPassword: "local-test-password",
        faculty: "FKI", matricNumber: " bi23-0111 ", ...values,
      })) form.set(key, value);
      return exports.registerMember({ status: "idle" }, form);
    },
  };
}

test("valid student signup sends canonical identity to the existing verification flow", async () => {
  for (const faculty of Object.keys(validation.STUDENT_FACULTIES)) {
    const signup = registration();
    const state = await signup.submit({ faculty });
    assert.equal(state.status, "success");
    assert.match(state.message, /University Identity/);
    assert.deepEqual(signup.calls[0].options.data, {
      display_name: "Campus Student", faculty, matric_number: "BI23-0111",
    });
    assert.equal(signup.calls[0].options.emailRedirectTo, "http://localhost:3000/auth/callback?flow=signup");
  }
});

test("student validation rejects missing and invalid values before signup", async () => {
  const signup = registration();
  for (const [overrides, field] of [
    [{ faculty: "" }, "faculty"], [{ faculty: "FKJ" }, "faculty"], [{ faculty: "constructor" }, "faculty"],
    [{ matricNumber: "" }, "matricNumber"], [{ matricNumber: "AB/1" }, "matricNumber"],
    [{ matricNumber: "ABC" }, "matricNumber"], [{ matricNumber: "A".repeat(21) }, "matricNumber"],
  ]) {
    const state = await signup.submit(overrides);
    assert.equal(state.status, "error");
    assert.equal(state.field, field);
  }
  assert.equal(signup.calls.length, 0);
});

test("a database signup failure is reported without confirming matric ownership", async () => {
  const signup = registration({ code: "unexpected_failure", message: "Database error saving new user" });
  const state = await signup.submit();
  assert.equal(state.status, "error");
  assert.match(state.message, /check your faculty and matric number/i);
});

test("staff signup ignores student fields and preserves the existing metadata", async () => {
  const signup = registration();
  assert.equal((await signup.submit({ email: "staff@ums.edu.my", faculty: "", matricNumber: "" })).status, "success");
  assert.deepEqual(signup.calls[0].options.data, { display_name: "Campus Student" });
  assert.equal(new URL(signup.calls[0].options.emailRedirectTo).searchParams.get("flow"), "signup");
  assert.equal(validation.studentFacultyLabel("Legacy faculty"), "Legacy faculty");
});
