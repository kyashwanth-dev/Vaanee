import test from "node:test";
import assert from "node:assert/strict";
import { isSupportedLanguage, SUPPORTED_LANGUAGES } from "./languages.js";

test("caption languages map to supported AWS Translate codes", () => {
  for (const [locale, language] of Object.entries(SUPPORTED_LANGUAGES)) {
    assert.match(locale, /^[a-z]{2}-[A-Z]{2}$/);
    assert.match(language.translateCode, /^[a-z]{2}$/);
    assert.equal(isSupportedLanguage(locale), true);
  }
  assert.equal(isSupportedLanguage("xx-XX"), false);
  assert.equal(isSupportedLanguage(undefined), false);
});
