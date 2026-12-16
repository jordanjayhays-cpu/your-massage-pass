import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import StudioPhoto, { studioCardArt } from "../StudioPhoto";

describe("studio cards keep genuine photos and use their original house art fallback", () => {
  it("uses the supplied studio image ahead of any artwork", () => {
    render(<StudioPhoto name="Fixture Studio" ownImage="/venue-fixture.jpg" />);
    expect(screen.getByRole("img", { name: "Fixture Studio" }).getAttribute("src")).toBe("/venue-fixture.jpg");
    expect(screen.queryByTestId("studio-house-art")).toBeNull();
  });
  it("uses stable local decorative artwork without presenting it as a studio photo", () => {
    render(<StudioPhoto name="Fixture Studio" hood="Centro" />);
    const art = screen.getByTestId("studio-house-art");
    const image = art.querySelector("img")!;
    expect(image.getAttribute("src")).toBe(studioCardArt("Fixture Studio", "Centro").src);
    expect(image.getAttribute("src")).toMatch(/\/(ambience-candles|oil-massage|thai-stretch)\.jpg$/);
    expect(image.getAttribute("alt")).toBe("");
    expect(art.getAttribute("aria-hidden")).toBe("true");
    expect(within(art).queryByText(/stock photo/i)).toBeNull();
  });
  it("handles both image failures without a broken image or a stock-photo badge", () => {
    render(<StudioPhoto name="Fixture Studio" ownImage="/venue-fixture.jpg" />);
    fireEvent.error(screen.getByRole("img", { name: "Fixture Studio" }));
    fireEvent.error(screen.getByTestId("studio-house-art").querySelector("img")!);
    expect(screen.getByTestId("place-tile")).toBeTruthy();
    expect(screen.queryByText(/stock photo/i)).toBeNull();
  });
});
