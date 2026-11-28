import { describe, expect, it } from "vitest";
import { createPinKeys, decryptJson, encryptJson, unlock } from "./crypto";

describe("PIN-Verschlüsselung", () => {
  it("entschlüsselt mit der richtigen PIN und verwirft falsche PINs", async () => {
    const keys = await createPinKeys("1234");
    const payload = { schueler: "Max Mustermann", note: 1.75 };
    const cipher = await encryptJson(keys.key, payload);

    expect(cipher).not.toContain("Max Mustermann");

    const again = await unlock("1234", keys.salt, keys.iterations, keys.verifier, keys.wrappedKey);
    expect(again).not.toBeNull();
    await expect(decryptJson(again!, cipher)).resolves.toEqual(payload);

    const wrong = await unlock("9999", keys.salt, keys.iterations, keys.verifier, keys.wrappedKey);
    expect(wrong).toBeNull();
  });

  it("behält den Master-Key bei einem PIN-Wechsel", async () => {
    const oldKeys = await createPinKeys("1234");
    const cipher = await encryptJson(oldKeys.key, { note: "2+" });
    const newKeys = await createPinKeys("5678", oldKeys.key);

    const unlocked = await unlock("5678", newKeys.salt, newKeys.iterations, newKeys.verifier, newKeys.wrappedKey);
    expect(unlocked).not.toBeNull();
    await expect(decryptJson(unlocked!, cipher)).resolves.toEqual({ note: "2+" });
  });
});
