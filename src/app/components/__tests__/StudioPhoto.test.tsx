import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import StudioPhoto from "../StudioPhoto";
import { STOCK_PHOTOS, sizedPhoto } from "@/lib/studioImages";

// Jordan, 16 Dec: "Back to labelled stock". Each studio without its own photo
// shows its own stock photo (assignStockSlots, one per studio), always with a
// visible "Stock photo" label, so a stock picture is never taken for the room.
const STOCK = STOCK_PHOTOS[0];

describe("StudioPhoto: own photo, else labelled stock photo, else the letter tile", () => {
  it("shows the studio's own photo with its name and no label", () => {
    render(<StudioPhoto name="Fixture Studio" ownImage="/venue-fixture.jpg" stockImage={STOCK} />);
    expect(screen.getByRole("img", { name: "Fixture Studio" }).getAttribute("src")).toBe("/venue-fixture.jpg");
    expect(screen.queryByTestId("stock-label")).toBeNull();
  });

  it("shows the stock photo, sized for the slot, with the visible label", () => {
    const { container } = render(<StudioPhoto name="Fixture Studio" hood="Centro" stockImage={STOCK} width={360} />);
    const img = container.querySelector("img[data-stock-photo]")!;
    expect(img.getAttribute("src")).toBe(sizedPhoto(STOCK, 360));
    expect(img.getAttribute("alt")).toBe("");
    expect(screen.getByTestId("stock-label").textContent).toMatch(/stock photo/i);
    expect(screen.queryByTestId("place-tile")).toBeNull();
  });

  it("falls back to the stock photo when the own photo fails, then to the tile", () => {
    const { container } = render(<StudioPhoto name="Fixture Studio" ownImage="/venue-fixture.jpg" stockImage={STOCK} />);
    fireEvent.error(screen.getByRole("img", { name: "Fixture Studio" }));
    expect(screen.getByTestId("stock-label")).toBeTruthy();
    fireEvent.error(container.querySelector("img[data-stock-photo]")!);
    expect(screen.getByTestId("place-tile")).toBeTruthy();
    expect(screen.queryByTestId("stock-label")).toBeNull();
  });

  it("never shows a picture without a label when there is no own photo", () => {
    render(<StudioPhoto name="Fixture Studio" hood="Centro" />);
    expect(screen.getByTestId("place-tile")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
