import { describe, expect, it } from "vitest";
import {
  hostfullyPropertyAddress,
  planHostfullyPropertyImports,
  type HostfullyImportCandidate,
} from "../lib/hostfully";

function candidate(overrides: Partial<HostfullyImportCandidate> & { propertyUid: string; name: string }): HostfullyImportCandidate {
  return { address: null, city: null, country: null, isActive: true, ...overrides };
}

describe("Hostfully property directory import", () => {
  it("links an unlinked directory entry with the same name instead of creating a duplicate", () => {
    const plan = planHostfullyPropertyImports(
      [candidate({ propertyUid: "hf-1", name: "Villa Palm Beach" })],
      [{ id: "lp-1", name: "villa palm-beach" }],
      [],
    );
    expect(plan.link).toEqual([{ luchaPropertyId: "lp-1", hostfullyPropertyUid: "hf-1" }]);
    expect(plan.create).toEqual([]);
  });

  it("creates a directory entry for an active Hostfully property with no match", () => {
    const plan = planHostfullyPropertyImports(
      [candidate({ propertyUid: "hf-2", name: " Eagle Beach Condo ", address: "Irausquin Blvd 10", city: "Noord", country: "AW" })],
      [{ id: "lp-1", name: "Villa Palm Beach" }],
      [],
    );
    expect(plan.link).toEqual([]);
    expect(plan.create).toEqual([{
      hostfullyPropertyUid: "hf-2",
      name: "Eagle Beach Condo",
      address: "Irausquin Blvd 10, Noord, AW",
    }]);
  });

  it("skips properties that are already linked, inactive in Hostfully, or ambiguous by name", () => {
    const plan = planHostfullyPropertyImports(
      [
        candidate({ propertyUid: "hf-linked", name: "Already Linked" }),
        candidate({ propertyUid: "hf-inactive", name: "Deleted Listing", isActive: false }),
        candidate({ propertyUid: "hf-ambiguous", name: "Twin House" }),
      ],
      [
        { id: "lp-linked", name: "Already Linked" },
        { id: "lp-twin-a", name: "Twin House" },
        { id: "lp-twin-b", name: "Twin house" },
      ],
      [{ luchaPropertyId: "lp-linked", hostfullyPropertyUid: "hf-linked" }],
    );
    expect(plan.link).toEqual([]);
    expect(plan.create).toEqual([]);
  });

  it("never links the same directory entry to two Hostfully properties in one run", () => {
    const plan = planHostfullyPropertyImports(
      [
        candidate({ propertyUid: "hf-a", name: "Sunset Apartment" }),
        candidate({ propertyUid: "hf-b", name: "Sunset Apartment" }),
      ],
      [{ id: "lp-sunset", name: "Sunset Apartment" }],
      [],
    );
    expect(plan.link).toEqual([{ luchaPropertyId: "lp-sunset", hostfullyPropertyUid: "hf-a" }]);
    // The second listing has no free directory entry left, so it is imported as its own entry.
    expect(plan.create).toEqual([{ hostfullyPropertyUid: "hf-b", name: "Sunset Apartment", address: "Sunset Apartment" }]);
  });

  it("falls back to the property name when Hostfully sends no address", () => {
    expect(hostfullyPropertyAddress({ name: "Casa Azul", address: null, city: null, country: null })).toBe("Casa Azul");
    expect(hostfullyPropertyAddress({ name: "Casa Azul", address: "  ", city: "Oranjestad", country: null })).toBe("Oranjestad");
  });
});
