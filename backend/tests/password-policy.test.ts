import test from "node:test";
import assert from "node:assert/strict";
import { passwordStrength, canSaveNewPassword, generateStrongPassword } from "../src/password-policy.js";

test("weak passwords cannot be accepted even with Allow", () => {
  for (const value of ["", "abc", "Password123!", "PasswordABC123!", "Abcdefghijklmn123!", "Qwertyuiop123!", "aaaaaaaaaaaa", "123456789012", "Admin123456", "x".repeat(129)]) {
    assert.equal(passwordStrength(value), "Weak");
    assert.equal(canSaveNewPassword(value, false), false);
    assert.equal(canSaveNewPassword(value, true), false);
  }
});
test("medium passwords require explicit allow", () => {
  for (const value of ["MossLake29", "some random text 2026", "GardenPebble202"]) {
    assert.equal(passwordStrength(value), "Medium");
    assert.equal(canSaveNewPassword(value, false), false);
    assert.equal(canSaveNewPassword(value, true), true);
  }
});
test("strong passwords are accepted without allow", () => {
  for (const value of ["Turtle7!PebbleRiver", "several quiet tokens together"]) {
    assert.equal(passwordStrength(value), "Strong");
    assert.equal(canSaveNewPassword(value, false), true);
  }
});
test("secure generated passwords have all character classes, correct length, and are strong", () => {
  const generated = new Set<string>();
  for (let i = 0; i < 500; i++) {
    const result = generateStrongPassword();
    assert.equal(result.length, 22);
    assert.match(result, /[a-z]/);
    assert.match(result, /[A-Z]/);
    assert.match(result, /[0-9]/);
    assert.match(result, /[^a-zA-Z0-9]/);
    assert.equal(passwordStrength(result), "Strong");
    generated.add(result);
  }
  assert.equal(generated.size, 500);
  assert.equal(generateStrongPassword(16).length, 16);
  assert.equal(generateStrongPassword(128).length, 128);
  assert.throws(() => generateStrongPassword(8), RangeError);
});

